// The memory tools as the plugin serves them: a local MCP server over stdin and stdout that passes
// each message to Alexein's with the key the hooks use, so one sign-in serves both.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { base, hooks, KEY, network, respond, SCRIPT } from "./helpers.mjs";

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};
const INITIALIZED = { jsonrpc: "2.0", method: "notifications/initialized" };
const CALL = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_search", arguments: { query: "q" } } };
const SIGN_IN = { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "alexein_sign_in", arguments: {} } };
const CHANGED = { jsonrpc: "2.0", method: "notifications/tools/list_changed" };
const LIST = { jsonrpc: "2.0", id: 2, method: "tools/list" };
const RESULT = { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "alexein" } } };

let t;
let options;
beforeEach(() => {
  t = base();
  options = { env: { ...t.env, CI: "1" }, data: t.data, host: hooks.CLAUDE };
});
afterEach(() => t.done());

const relay = async (message, net, session = { version: "", id: "" }) => {
  hooks.io.fetch = net ?? t.refuse;
  try {
    return (await hooks.relay(options, message, session)).map((line) => JSON.parse(line));
  } finally {
    hooks.io.fetch = t.refuse;
  }
};

describe("the memory tools", () => {
  it("pass each message on with the key, as the person's own memory", async () => {
    const session = { version: "", id: "" };
    const net = network(respond(200, RESULT), respond(202, ""), respond(200, { jsonrpc: "2.0", id: 2, result: { tools: [] } }));
    assert.deepEqual(await relay(INITIALIZE, net, session), [RESULT]);
    assert.deepEqual(await relay(INITIALIZED, net, session), []);
    assert.deepEqual(await relay(LIST, net, session), [{ jsonrpc: "2.0", id: 2, result: { tools: [] } }]);
    const [first, , last] = net.requests;
    assert.equal(first.url, "https://api.example.test/v1/mcp");
    assert.equal(first.method, "POST");
    assert.equal(first.headers.authorization, `Bearer ${KEY}`);
    assert.equal(first.headers["x-alexein-user"], "me");
    assert.equal(first.headers.accept, "application/json, text/event-stream");
    assert.ok(!("mcp-protocol-version" in first.headers));
    assert.deepEqual(first.body, INITIALIZE);
    assert.equal(last.headers["mcp-protocol-version"], "2025-06-18"); // the version initialize agreed
  });

  it("pass on what a stream carries", async () => {
    const event = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "memory_search" }] } })}\n\n`;
    const net = network(respond(200, event, { "content-type": "text/event-stream" }));
    assert.deepEqual(await relay(LIST, net), [{ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "memory_search" }] } }]);
  });

  it("answer a refusal as an error to the request", async () => {
    const refused = { jsonrpc: "2.0", id: null, error: { code: -32600, message: "the token lacks memory:read" } };
    const [answer] = await relay(LIST, network(respond(403, refused)));
    assert.equal(answer.id, 2);
    assert.match(answer.error.message, /HTTP 403: the token lacks memory:read/);
    assert.ok(!fs.existsSync(path.join(t.data, "refused.json")));
  });

  it("mark a key the API refuses, and stop using it", async () => {
    const [answer] = await relay(LIST, network(respond(401, {})));
    assert.equal(answer.id, 2);
    assert.match(answer.error.message, /HTTP 401/);
    assert.ok(fs.existsSync(path.join(t.data, "refused.json")));
    const [again] = await relay(CALL); // `refuse`: not sent again
    assert.equal(again.result.isError, true);
    assert.match(again.result.content[0].text, /refused the key set for Claude Code/);
    assert.equal(t.reached, false);
  });

  it("say Alexein could not be reached when it cannot", async () => {
    const [answer] = await relay(LIST, network(new TypeError("fetch failed")));
    assert.match(answer.error.message, /could not be reached/);
  });

  it("start without a key: answer initialize, start the sign-in where a person can see it, offer it as a tool", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    const session = { version: "", id: "", unsigned: false };
    let [answer] = await relay(INITIALIZE, undefined, session); // `refuse`: nothing is sent
    assert.equal(answer.id, 1);
    assert.equal(answer.result.protocolVersion, "2025-06-18");
    assert.deepEqual(answer.result.capabilities, { tools: { listChanged: true } });
    assert.match(answer.result.instructions, /not signed in for Claude Code/);
    assert.match(answer.result.instructions, /\/alexein:sign-in/);
    assert.deepEqual(t.helpers, []); // CI: nobody to see a browser
    assert.deepEqual(await relay(INITIALIZED, undefined, session), []);
    [answer] = await relay(LIST, undefined, session);
    assert.deepEqual(answer.result.tools.map((tool) => tool.name), ["alexein_sign_in"]);
    [answer] = await relay(CALL, undefined, session);
    assert.equal(answer.result.isError, true);
    assert.match(answer.result.content[0].text, /not signed in/);

    // A person at the session, and the console of the API configured here.
    options.env = { ...options.env, CI: "", CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0", ALEXEIN_CONSOLE_URL: "https://console.example.test" };
    const wait = hooks.HOSTS[hooks.CLAUDE].mcpWait;
    hooks.HOSTS[hooks.CLAUDE].mcpWait = 1;
    const started = Date.now();
    try {
      [answer] = await relay(INITIALIZE, undefined, session);
    } finally {
      hooks.HOSTS[hooks.CLAUDE].mcpWait = wait;
    }
    const waited = Date.now() - started;
    assert.ok(waited >= 900 && waited < 2500, `waited ${waited} ms`); // the sign-in it started, a while; then on its own
    assert.equal(answer.result.capabilities.tools.listChanged, true);
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    [answer] = await relay(LIST, undefined, session); // only initialize starts it by itself
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    [answer] = await relay(SIGN_IN, undefined, session); // the tool opens it on demand
    assert.equal(answer.result.isError, false);
    assert.match(answer.result.content[0].text, /browser is opening/);
    assert.deepEqual(t.helpers, ["sign-in-helper", "sign-in-helper"]);
    assert.equal(t.reached, false);
  });

  it("say no browser opens where none can, or with ALEXEIN_SIGN_IN=0, and give the address instead", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    options.env.ALEXEIN_CONSOLE_URL = "http://127.0.0.1:9";
    const attended = { CI: "", CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0" };
    for (const env of [{ CI: "1" }, { SSH_CONNECTION: "1 2 3 4" }, { ...attended, ALEXEIN_SIGN_IN: "0" }]) {
      options.env = { ...options.env, CI: "", ...env };
      const session = { version: "", id: "", unsigned: false };
      let [answer] = await relay(INITIALIZE, undefined, session);
      assert.doesNotMatch(answer.result.instructions, /browser/, JSON.stringify(env));
      assert.match(answer.result.instructions, /\/alexein:sign-in gives the address to sign in/);
      [answer] = await relay(LIST, undefined, session);
      assert.doesNotMatch(answer.result.tools[0].description, /browser/);
      [answer] = await relay(SIGN_IN, undefined, session);
      assert.match(answer.result.content[0].text, /open this address in a browser on any computer/);
      assert.deepEqual(t.helpers, []);
    }
  });

  it("wait for the sign-in initialize starts, before its helper has taken the lock, and use its key", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    options.env = { ...options.env, CI: "", CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0", ALEXEIN_CONSOLE_URL: "https://console.example.test" };
    // The helper as it really starts: a moment later, then the key once the person allows it. No lock is
    // taken before `relay` asks.
    hooks.io.detach = (_cfg, argv) => {
      t.helpers.push(argv[0]);
      setTimeout(() => {
        fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "ax_minted_0123456789abcdef", api_url: "https://api.example.test" }));
      }, 700);
    };
    const net = network(respond(200, RESULT));
    assert.deepEqual(await relay(INITIALIZE, net), [RESULT]);
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    assert.equal(net.requests[0].headers.authorization, "Bearer ax_minted_0123456789abcdef");
  });

  it("wait under each agent's own start-up timeout", () => {
    assert.equal(hooks.HOSTS[hooks.CLAUDE].mcpWait, 20); // Claude Code gives a server 30 s
    for (const id of ["codex", "cursor", "copilot"]) assert.equal(hooks.HOSTS[id].mcpWait, 8); // Codex 10 s
  });

  it("keep the memory tools read-only where saving is turned off for them", async () => {
    options.env.CLAUDE_PLUGIN_OPTION_TOOLS_SAVE = "false";
    const tools = [{ name: "memory_search" }, { name: "memory_add" }, { name: "memory_suggest_procedure" }];
    const net = network(respond(200, { jsonrpc: "2.0", id: 2, result: { tools } }));
    const [listed] = await relay(LIST, net);
    assert.deepEqual(listed.result.tools, [{ name: "memory_search" }]);
    for (const name of ["memory_add", "memory_suggest_procedure"]) {
      const save = { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name, arguments: {} } };
      const [refused] = await relay(save); // `refuse`: not sent
      assert.equal(refused.result.isError, true, name);
      assert.match(refused.result.content[0].text, /read only/);
    }
    options.env.CLAUDE_PLUGIN_OPTION_TOOLS_SAVE = "${user_config.tools_save}"; // unset: saving on
    assert.equal(new hooks.Config(options).toolsSave, true);
  });

  it("tell the agent its tools changed once the key is there, and pass everything on from then", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    const session = { version: "", id: "", unsigned: false };
    await relay(INITIALIZE, undefined, session);
    assert.equal(session.unsigned, true);
    fs.mkdirSync(t.data, { recursive: true });
    fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "ax_minted_0123456789abcdef", api_url: "https://api.example.test" }));
    const answer = { jsonrpc: "2.0", id: 3, result: { content: [] } };
    const net = network(respond(200, answer));
    assert.deepEqual(await relay(CALL, net, session), [CHANGED, answer]);
    assert.equal(net.requests[0].headers.authorization, "Bearer ax_minted_0123456789abcdef");
    assert.equal(net.requests[0].headers["mcp-protocol-version"], "2025-06-18"); // the version initialize agreed
    assert.equal(session.unsigned, false);
  });

  it("ask again about a key Alexein could not be reached to confirm, on the next call", async () => {
    let asks = 0;
    hooks.io.keyKind = async (_cfg, timeout) => {
      asks++;
      assert.equal(timeout, 10); // a tool call may take longer than a hook
      if (asks === 1) throw new TypeError("fetch failed");
      return "personal";
    };
    fs.rmSync(path.join(t.data, "key-kind.json"), { force: true });
    let [answer] = await relay(CALL);
    assert.match(answer.result.content[0].text, /could not be reached to confirm/);
    [answer] = await relay(CALL); // a moment later: not asked again yet, and nothing sent
    assert.match(answer.result.content[0].text, /could not be reached to confirm/);
    assert.equal(asks, 1);
    // Ten seconds on, not five minutes as a hook waits: asked again, and the call goes through.
    const file = path.join(t.data, "key-kind.json");
    const kinds = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const entry of Object.values(kinds)) entry.unknown_at = new Date(Date.now() - 11000).toISOString();
    fs.writeFileSync(file, JSON.stringify(kinds));
    const result = { jsonrpc: "2.0", id: 3, result: { content: [] } };
    [answer] = await relay(CALL, network(respond(200, result)));
    assert.deepEqual(answer, result);
    assert.equal(asks, 2);
  });

  it("never hand the agent an answer that is not JSON-RPC", async () => {
    const [answer] = await relay(LIST, network(respond(200, "<html>bad gateway</html>", { "content-type": "text/html" })));
    assert.equal(answer.id, 2);
    assert.match(answer.error.message, /could not be read/);
  });

  it("join an event's data lines as one message", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [] } }, null, 1).split("\n");
    const event = body.map((line) => `data: ${line}`).join("\n") + "\n\n";
    const net = network(respond(200, event, { "content-type": "text/event-stream" }));
    assert.deepEqual(await relay(LIST, net), [{ jsonrpc: "2.0", id: 2, result: { tools: [] } }]);
  });

  it("ignore an option Claude Code left unset", async () => {
    options.env.CLAUDE_PLUGIN_OPTION_API_KEY = "${user_config.api_key}";
    options.env.CLAUDE_PLUGIN_OPTION_API_URL = "${user_config.api_url}";
    const cfg = new hooks.Config(options);
    assert.equal(cfg.key, "");
    assert.equal(cfg.api, hooks.DEFAULT_API);
    const [answer] = await relay(LIST); // `refuse`: nothing sent
    assert.deepEqual(answer.result.tools.map((tool) => tool.name), ["alexein_sign_in"]);
  });

  it("never use a project's key", async () => {
    hooks.io.keyKind = async () => "project:acme.production";
    const [answer] = await relay(CALL);
    assert.match(answer.result.content[0].text, /not a personal key/);
    assert.equal(t.reached, false);
  });

  it("as a real process: answer at once without a key, then pick up the sign-in's key when it lands", async () => {
    const asked = [];
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      asked.push({ method: message.method, auth: request.headers.authorization });
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "memory_search" }] } }));
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const api = `http://127.0.0.1:${server.address().port}`;
    try {
      fs.mkdirSync(t.data, { recursive: true });
      const child = spawn(process.execPath, [SCRIPT, "mcp"], {
        env: { PATH: process.env.PATH, HOME: t.tmp, CI: "1", CLAUDE_PLUGIN_DATA: t.data },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const closed = new Promise((done) => child.on("close", done));
      const lines = [];
      let err = "";
      let buffer = "";
      child.stderr.on("data", (chunk) => (err += chunk));
      child.stdout.on("data", (chunk) => {
        buffer += chunk;
        const parts = buffer.split("\n");
        buffer = parts.pop();
        lines.push(...parts.filter(Boolean).map((line) => JSON.parse(line)));
      });
      const arrived = async (count) => {
        const deadline = Date.now() + 8000;
        while (lines.length < count) {
          if (Date.now() > deadline) throw new Error(`waited for ${count} lines, have ${JSON.stringify(lines)}`);
          await new Promise((done) => setTimeout(done, 20));
        }
      };
      const started = Date.now();
      child.stdin.write(JSON.stringify(INITIALIZE) + "\n");
      await arrived(1);
      assert.ok(Date.now() - started < 3000, "initialize is answered without waiting for a sign-in");
      assert.equal(lines[0].id, 1);
      assert.match(lines[0].result.instructions, /not signed in/);
      // The sign-in lands (the helper writes this): the agent is told, and its next list goes to Alexein.
      fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "ax_minted_0123456789abcdef", api_url: api }));
      await arrived(2);
      assert.deepEqual(lines[1], CHANGED);
      child.stdin.end(JSON.stringify(LIST) + "\n");
      await arrived(3);
      await closed;
      assert.deepEqual(lines[2].result.tools, [{ name: "memory_search" }]);
      assert.deepEqual(asked, [{ method: "tools/list", auth: "Bearer ax_minted_0123456789abcdef" }]);
      assert.equal(err, "");
    } finally {
      server.close();
    }
  });

  it("run as Claude Code runs them: one message a line in, one a line out", async () => {
    const asked = [];
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      asked.push({ method: message.method, auth: request.headers.authorization, version: request.headers["mcp-protocol-version"] });
      if (!("id" in message)) return response.writeHead(202).end();
      const result = message.method === "initialize" ? RESULT.result : { tools: [{ name: "memory_search" }] };
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const api = `http://127.0.0.1:${server.address().port}`;
    try {
      fs.mkdirSync(t.data, { recursive: true });
      fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "tm_minted_0123456789abcdef", api_url: api }));
      const child = spawn(process.execPath, [SCRIPT, "mcp"], {
        env: { PATH: process.env.PATH, HOME: t.tmp, CLAUDE_PLUGIN_DATA: t.data, CLAUDE_PLUGIN_OPTION_API_KEY: "${user_config.api_key}" },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.stdin.end([INITIALIZE, INITIALIZED, LIST].map((m) => JSON.stringify(m)).join("\n") + "\n");
      const code = await new Promise((done) => child.on("close", done));
      assert.equal(code, 0);
      assert.equal(err, "");
      const lines = out.trim().split("\n").map((line) => JSON.parse(line));
      assert.deepEqual(lines.map((m) => m.id).sort(), [1, 2]);
      assert.deepEqual(lines.find((m) => m.id === 2).result.tools, [{ name: "memory_search" }]);
      assert.deepEqual(asked.map((a) => a.method), ["initialize", "notifications/initialized", "tools/list"]);
      assert.ok(asked.every((a) => a.auth === "Bearer tm_minted_0123456789abcdef"));
      assert.equal(asked[2].version, "2025-06-18");
    } finally {
      server.close();
    }
  });
});

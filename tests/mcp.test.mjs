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
    const [again] = await relay(LIST); // `refuse`: not sent again
    assert.match(again.error.message, /refused the key set for Claude Code/);
    assert.equal(t.reached, false);
  });

  it("say Alexein could not be reached when it cannot", async () => {
    const [answer] = await relay(LIST, network(new TypeError("fetch failed")));
    assert.match(answer.error.message, /could not be reached/);
  });

  it("say how to sign in without a key, and start the sign-in where a person can see it", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    let [answer] = await relay(INITIALIZE);
    assert.equal(answer.id, 1);
    assert.match(answer.error.message, /not signed in for Claude Code/);
    assert.match(answer.error.message, /\/alexein:sign-in/);
    assert.match(answer.error.message, /reconnect alexein in \/mcp/);
    assert.deepEqual(t.helpers, []); // CI: nobody to see a browser
    assert.deepEqual(await relay(INITIALIZED), []);

    // A person at the session, and the console of the API configured here.
    options.env = { ...options.env, CI: "", CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0", ALEXEIN_CONSOLE_URL: "https://console.example.test" };
    const started = Date.now();
    [answer] = await relay(INITIALIZE);
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    assert.ok(Date.now() - started < 1500); // no sign-in holds the lock here: nothing to wait for
    assert.match(answer.error.message, /not signed in/);
    [answer] = await relay(LIST); // only initialize starts it
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
  });

  it("wait for a sign-in under way, and use its key", async () => {
    delete options.env.CLAUDE_PLUGIN_OPTION_API_KEY;
    options.env = { ...options.env, CI: "", CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0" };
    fs.mkdirSync(t.data, { recursive: true });
    const release = hooks.tryLock(path.join(t.data, "sign-in.lock")); // the helper, waiting for the browser
    setTimeout(() => {
      fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "tm_minted_0123456789abcdef", api_url: "https://api.example.test" }));
      release();
    }, 700);
    const net = network(respond(200, RESULT));
    assert.deepEqual(await relay(INITIALIZE, net), [RESULT]);
    assert.equal(net.requests[0].headers.authorization, "Bearer tm_minted_0123456789abcdef");
  });

  it("ignore an option Claude Code left unset", async () => {
    options.env.CLAUDE_PLUGIN_OPTION_API_KEY = "${user_config.api_key}";
    options.env.CLAUDE_PLUGIN_OPTION_API_URL = "${user_config.api_url}";
    const cfg = new hooks.Config(options);
    assert.equal(cfg.key, "");
    assert.equal(cfg.api, hooks.DEFAULT_API);
    const [answer] = await relay(LIST); // `refuse`: nothing sent
    assert.match(answer.error.message, /not signed in/);
  });

  it("never use a project's key", async () => {
    hooks.io.keyKind = async () => "project:acme.production";
    const [answer] = await relay(LIST);
    assert.match(answer.error.message, /not a personal key/);
    assert.equal(t.reached, false);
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

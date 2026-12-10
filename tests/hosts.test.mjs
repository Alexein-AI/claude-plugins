// The same hooks in the other agents: each one's JSON on stdin, run as `run <host> <action>`, the
// key in ALEXEIN_API_KEY. What each agent sends follows its own docs (HOSTS in the script); the
// transcripts follow files those agents wrote.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, it } from "node:test";

import { base, FLAGS_OFF, hooks, KEY, network, PLUGIN, respond, SCRIPT, SEARCH, withEnv } from "./helpers.mjs";

const QUESTION = "How did we set up the billing ledger again?";

let t;
beforeEach(() => {
  t = base();
  t.env = { ALEXEIN_API_KEY: KEY, ALEXEIN_API_URL: "https://api.example.test", HOME: t.tmp, ...FLAGS_OFF };
  /** One hook as `host` runs it; its stdout, trimmed. */
  t.runAs = async (host, action, payload = {}, net = t.refuse, env = {}) =>
    (await t.main(["run", host, action, t.data], payload, { net, env: { ...t.env, ...env } })).trim();
  t.sentItems = (net) => {
    const adds = net.requests.filter((r) => r.url.endsWith("/v2/memory/add"));
    assert.equal(adds.length, 1);
    return adds[0].body.items;
  };
});
afterEach(() => t.done());

describe("copilot", () => {
  // Copilot CLI and VS Code, PascalCase events: Claude Code's fields, top-level output.
  it("gives the lines at session start", async () => {
    assert.deepEqual(JSON.parse(await t.runAs("copilot", "session-start", { session_id: "c1" })), {
      additionalContext: hooks.LINES,
    });
  });

  it("gives the first search with the next tool result", async () => {
    const net = network(respond(200, SEARCH));
    const b = { session_id: "c1", cwd: "/work/billing" };
    assert.equal(await t.runAs("copilot", "prompt", { ...b, prompt: QUESTION }, net), "");
    assert.equal(net.requests.length, 1);
    assert.equal(net.requests[0].headers["user-agent"], `alexein-copilot/${hooks.VERSION}`);
    const tool = { ...b, tool_name: "view", tool_input: { path: "a.py" } };
    const out = JSON.parse(await t.runAs("copilot", "tool", tool));
    assert.match(out.additionalContext, /Prefers tabs over spaces\./);
    assert.equal(await t.runAs("copilot", "tool", tool), ""); // once
  });

  it("takes the exchange from its transcript", async () => {
    const transcript = path.join(t.tmp, "events.jsonl");
    fs.writeFileSync(
      transcript,
      [
        { type: "user.message", data: { content: "what is my coffee" } },
        { type: "assistant.message", data: { content: "", toolRequests: [{}] } },
        { type: "assistant.message", data: { content: "An oat flat white." } },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
    );
    const net = network(respond(202, {}));
    for (let n = 0; n < 5; n++) {
      const b = { session_id: "c1", cwd: "/work/billing" };
      await t.runAs("copilot", "prompt", { ...b, prompt: `q${n}` }, net);
      await t.runAs("copilot", "tool", { ...b, tool_name: "Bash", tool_input: { command: "make test" } }, net);
      await t.runAs("copilot", "stop", { ...b, transcript_path: transcript }, net);
    }
    const items = t.sentItems(net);
    assert.equal(items[0].session, "copilot-c1");
    assert.equal(items[0].text, "q0");
    assert.deepEqual(items[1].author, { name: "GitHub Copilot" });
    assert.equal(items[1].text, "Commands run: `make test`.\n\nAn oat flat white.");
    assert.deepEqual(items[0].metadata, { app: "copilot", project: "billing" });
    const add = net.requests.find((r) => r.url.endsWith("/add"));
    assert.equal(add.headers["idempotency-key"], "copilot-c1-1-5");
  });

  it("gives the lines and touches nothing without a key", async () => {
    const out = await t.runAs("copilot", "session-start", { session_id: "c1" }, t.refuse, { ALEXEIN_API_KEY: "" });
    const context = JSON.parse(out).additionalContext;
    assert.ok(context.startsWith(hooks.LINES + "\n- Automatic recall and saving are off"));
    assert.match(context, /run copilot sign-in/);
    assert.ok(context.includes(`alexein_hooks.mjs" run copilot sign-in "${t.data}"\``));
    assert.equal(await t.runAs("copilot", "prompt", { prompt: QUESTION }, t.refuse, { ALEXEIN_API_KEY: "" }), "");
  });

  it("finds its data folder from the hooks and from the memory tools alike", () => {
    // Copilot gives its hooks COPILOT_PLUGIN_DATA and its plugin's MCP servers PLUGIN_DATA.
    const hooksSee = new hooks.Config({ env: { COPILOT_PLUGIN_DATA: "/d/c" }, host: "copilot" });
    const toolsSee = new hooks.Config({ env: { PLUGIN_DATA: "/d/c" }, host: "copilot" });
    assert.equal(hooksSee.data, "/d/c");
    assert.equal(toolsSee.data, "/d/c");
  });
});

describe("cursor", () => {
  // Cursor: conversation_id, a prompt hook that only says go on, the reply in its own hook.
  it("always lets the prompt go on", async () => {
    assert.deepEqual(JSON.parse(await t.runAs("cursor", "prompt", { conversation_id: "k1", prompt: "hi" })), { continue: true });
    const offline = await t.runAs("cursor", "prompt", { prompt: "hi" }, t.refuse, { ALEXEIN_API_KEY: "" });
    assert.deepEqual(JSON.parse(offline), { continue: true });
  });

  it("prints nothing at session start: its rule carries the lines", async () => {
    assert.equal(await t.runAs("cursor", "session-start", { conversation_id: "k1" }), "");
  });

  it("searches, notes the tool, keeps the reply, then stops", async () => {
    const net = network(respond(200, SEARCH), respond(202, {}));
    const b = { conversation_id: "k1", workspace_roots: ["/work/billing"] };
    await t.runAs("cursor", "prompt", { ...b, prompt: QUESTION }, net);
    const tool = { ...b, tool_name: "Write", tool_input: { file_path: "/work/billing/ledger.py" }, cwd: "/work/billing" };
    const out = JSON.parse(await t.runAs("cursor", "tool", tool, net));
    assert.match(out.additional_context, /Works on the Lisbon billing service\./);
    await t.runAs("cursor", "reply", { ...b, text: "Postgres, in ledger.py." }, net);
    await t.runAs("cursor", "stop", { ...b, status: "completed" }, net);
    const state = t.state("k1");
    const exchange = state.exchanges[0];
    assert.equal(exchange.user, QUESTION);
    assert.equal(exchange.assistant, "Postgres, in ledger.py.");
    assert.equal(exchange.work, "Files changed: ledger.py.");
    assert.ok(!("reply" in state));
  });

  it("takes its shell tool for a command", async () => {
    const b = { conversation_id: "k1" };
    await t.runAs("cursor", "prompt", { ...b, prompt: "run it" });
    await t.runAs("cursor", "tool", { ...b, tool_name: "Shell", tool_input: { command: "pnpm test" } });
    assert.match(fs.readFileSync(path.join(t.data, "sessions", "k1.work.jsonl"), "utf8"), /pnpm test/);
  });
});

describe("codex", () => {
  // Codex: Claude Code's fields and output; apply_patch names its files in the patch.
  it("gives prompt context as Claude Code takes it", async () => {
    const net = network(respond(200, SEARCH));
    const shown = JSON.parse(await t.runAs("codex", "prompt", { session_id: "x1", prompt: QUESTION }, net)).hookSpecificOutput;
    assert.equal(shown.hookEventName, "UserPromptSubmit");
    assert.match(shown.additionalContext, /Prefers tabs/);
    assert.equal(await t.runAs("codex", "session-start", { session_id: "x1" }), hooks.LINES);
  });

  it("names the files of apply_patch", async () => {
    const b = { session_id: "x1", cwd: "/work/billing" };
    await t.runAs("codex", "prompt", { ...b, prompt: "fix it" });
    const patch =
      "*** Begin Patch\n*** Update File: src/ledger.py\n@@\n-a\n+b\n" +
      "*** Add File: /work/billing/tests/test_ledger.py\n+x\n*** End Patch";
    await t.runAs("codex", "tool", { ...b, tool_name: "apply_patch", tool_input: { command: patch } });
    await t.runAs("codex", "stop", { ...b, last_assistant_message: "Done." });
    assert.equal(t.state("x1").exchanges[0].work, "Files changed: src/ledger.py, tests/test_ledger.py.");
  });

  it("names the files a patch writes, as OpenCode and Codex read it", () => {
    const patch = [
      "*** Begin Patch",
      "  *** Update File: src/old.py",
      "*** Move to: src/new.py",
      "@@",
      " *** Delete File: a context line, not a header",
      "-a",
      "+b",
      "*** Add File: notes.md",
      "+*** Update File: a line of the file",
      "  *** Delete File: gone.txt",
      "*** Update File: kept.py",
      "  *** Move to: an indented line is no move",
      "*** End Patch",
    ].join("\n");
    assert.deepEqual(hooks.patchFiles(patch), ["src/new.py", "notes.md", "gone.txt", "kept.py"]);
  });

  it("names a patch's files from the session's folder, not the process's", async () => {
    // The session's folder above this process's: ../ledger.py is outside it, ./api/../notes.md inside.
    const b = { session_id: "x2", cwd: path.dirname(process.cwd()) };
    await t.runAs("codex", "prompt", { ...b, prompt: "fix it" });
    const patch = "*** Begin Patch\n*** Update File: ../ledger.py\n@@\n-a\n+b\n*** Add File: ./api/../notes.md\n+x\n*** End Patch";
    await t.runAs("codex", "tool", { ...b, tool_name: "apply_patch", tool_input: { input: patch } });
    await t.runAs("codex", "stop", { ...b, last_assistant_message: "Done." });
    assert.equal(t.state("x2").exchanges[0].work, "Files changed: ../ledger.py, notes.md.");
  });

  // Codex reads the folder through its portable manifest, plugin.json: mcp.json for the memory tools and the hooks it
  // names. Each runs here as Codex runs it (codex-rs agent_plugin_config.rs): a hook's command in a shell given
  // PLUGIN_ROOT and PLUGIN_DATA (and Claude Code's names for them), the server with ${PLUGIN_ROOT} filled in. Both
  // answer as the codex host, in the folder `@alexein/cli connect`'s hooks use, not PLUGIN_DATA.
  it("is a Codex plugin too: its hooks and memory tools run as codex, in codex's own folder", async () => {
    const read = (file) => JSON.parse(fs.readFileSync(path.join(PLUGIN, file), "utf8"));
    const manifest = read("plugin.json");
    assert.equal(manifest.name, "alexein");
    assert.equal(manifest.version, hooks.VERSION);
    const codex = read(manifest.extensions["com.openai"].hooks).hooks;
    const actions = Object.fromEntries(
      Object.entries(codex).map(([event, [group]]) => [event, group.hooks[0].command.match(/^node "\$\{PLUGIN_ROOT\}\/scripts\/alexein_hooks\.mjs" run codex ([a-z-]+)$/)?.[1]]),
    );
    // The events `@alexein/cli connect` writes into ~/.codex/hooks.json (sdk integrations/cli-js/src/connect.ts).
    assert.deepEqual(actions, { SessionStart: "session-start", UserPromptSubmit: "prompt", PostToolUse: "tool", Stop: "stop", PreCompact: "flush", SessionEnd: "flush" });
    const env = {
      PATH: process.env.PATH,
      HOME: t.tmp,
      PLUGIN_ROOT: PLUGIN,
      CLAUDE_PLUGIN_ROOT: PLUGIN,
      PLUGIN_DATA: t.data,
      CLAUDE_PLUGIN_DATA: t.data,
      CI: "1",
    };
    const own = path.join(t.tmp, ".alexein", "hooks", "codex");
    const started = spawnSync("/bin/sh", ["-c", codex.SessionStart[0].hooks[0].command], {
      input: JSON.stringify({ session_id: "x1", source: "startup" }),
      encoding: "utf8",
      env,
      timeout: 20000,
    });
    assert.equal(started.status, 0);
    assert.ok(started.stdout.startsWith(hooks.LINES + "\n- Automatic recall and saving are off"));
    assert.ok(started.stdout.includes(`run codex sign-in "${own}"`));
    assert.ok(fs.existsSync(path.join(own, "status.json")));
    assert.ok(!fs.existsSync(t.data));

    const server = read("mcp.json").mcpServers["alexein-ai"];
    assert.equal(server.command, "node");
    const child = spawn(process.execPath, server.args.map((arg) => arg.replaceAll("${PLUGIN_ROOT}", PLUGIN)), {
      env,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } };
    child.stdin.write(JSON.stringify(initialize) + "\n");
    const [line] = await once(createInterface({ input: child.stdout }), "line");
    child.stdin.end();
    await once(child, "close");
    const answer = JSON.parse(line).result;
    assert.equal(answer.serverInfo.name, "alexein");
    assert.match(answer.instructions, /not signed in for Codex\./);
  });

  it("keeps the commands' skills for the person to ask for", () => {
    // Codex reads no disable-model-invocation: a skill's agents/openai.yaml says whether the model may pick it
    // (codex-rs skills/src/model.rs, allows_implicit_invocation; true unless the policy says otherwise).
    for (const name of ["pause", "resume", "sign-in", "status"])
      assert.equal(fs.readFileSync(path.join(PLUGIN, "skills", name, "agents", "openai.yaml"), "utf8"), "policy:\n  allow_implicit_invocation: false\n", name);
    assert.ok(!fs.existsSync(path.join(PLUGIN, "skills", "memory", "agents")));
  });
});

describe("grok", () => {
  // Grok Build runs Claude Code's hooks/hooks.json, .mcp.json and skills as they are, naming its session in
  // GROK_SESSION_ID: Claude Code's commands, Claude Code's fields (with its own beside them), and context
  // taken only from its before- and after-tool hooks and its stop (Grok Build 1.0.106, against a stand-in model).
  const grok = (extra = {}) => ({
    ...t.env,
    GROK_SESSION_ID: "01a25c26",
    GROK_PLUGIN_DATA: t.data,
    CLAUDE_PLUGIN_DATA: t.data,
    ...extra,
  });
  const b = { hookEventName: "stop", session_id: "01a25c26", sessionId: "01a25c26", cwd: "/work/billing" };

  it("is told from Claude Code by its session's name", () => {
    assert.equal(hooks.hostOf(hooks.CLAUDE, { GROK_SESSION_ID: "g" }), "grok");
    assert.equal(hooks.hostOf(hooks.CLAUDE, { GROK_SESSION_ID: "g", CLAUDECODE: "1" }), hooks.CLAUDE);
    assert.equal(hooks.hostOf(hooks.CLAUDE, {}), hooks.CLAUDE);
    assert.equal(hooks.hostOf("codex", { GROK_SESSION_ID: "g" }), "codex");
  });

  it("adds nothing at session start or at the prompt, and the first search with the next tool result", async () => {
    // No profile asked for: nothing a session start prints reaches Grok Build's model.
    assert.equal(await t.main(["session-start"], { ...b, source: "new" }, { env: grok({ ALEXEIN_SESSION_PROFILE: "1" }) }), "");
    const net = network(respond(200, SEARCH));
    assert.equal(await t.main(["prompt"], { ...b, prompt: QUESTION }, { env: grok(), net }), "");
    assert.equal(net.requests[0].headers["user-agent"], `alexein-grok/${hooks.VERSION}`);
    const tool = { ...b, tool_name: "run_terminal_command", tool_input: { command: "make test" } };
    const shown = JSON.parse(await t.main(["tool"], tool, { env: grok() })).hookSpecificOutput;
    assert.equal(shown.hookEventName, "PostToolUse");
    assert.match(shown.additionalContext, /Prefers tabs over spaces\./);
  });

  it("records the exchange from the stop's reply, and not again at the session's end", async () => {
    await t.main(["prompt"], { ...b, prompt: "short" }, { env: grok() });
    await t.main(["tool"], { ...b, tool_name: "write", tool_input: { file_path: "/work/billing/ledger.py" } }, { env: grok() });
    await t.main(["tool"], { ...b, tool_name: "run_terminal_command", tool_input: { command: "npm test" } }, { env: grok() });
    await t.main(["stop"], { ...b, reason: "end_turn", last_assistant_message: "All green." }, { env: grok() });
    const transcript = path.join(t.tmp, "updates.jsonl");
    fs.writeFileSync(transcript, "");
    const started = Date.now();
    await t.main(["stop"], { ...b, reason: "shutdown", transcript_path: transcript }, { env: grok() });
    assert.ok(Date.now() - started < 500);
    const state = t.state("01a25c26");
    assert.equal(state.exchanges.length, 1);
    assert.equal(state.exchanges[0].assistant, "All green.");
    assert.equal(state.exchanges[0].work, "Files changed: ledger.py. Commands run: `npm test`.");
    assert.equal(hooks.addBody("01a25c26", state.exchanges, "/work/billing", hooks.HOSTS.grok).items[1].author.name, "Grok Build terminal");
  });

  it("records a stop that gives no reason", async () => {
    await t.main(["prompt"], { ...b, prompt: "short" }, { env: grok() });
    await t.main(["stop"], { ...b, last_assistant_message: "All green." }, { env: grok() });
    assert.equal(t.state("01a25c26").exchanges[0].assistant, "All green.");
  });

  it("names commands that work on its folder", async () => {
    // What its skills run, in its shell: Claude Code's commands with the folder as their argument.
    const env = { HOME: t.tmp, GROK_SESSION_ID: "01a25c26", CI: "1", ALEXEIN_CONSOLE_URL: "http://127.0.0.1:9" };
    assert.match(await t.main(["status", t.data], {}, { env }), /Automatic recall: off: \/alexein:sign-in turns it on/);
    assert.match(await t.main(["pause", t.data], {}, { env }), /\/alexein:resume turns it back on\.\n$/);
    assert.match(await t.main(["status", t.data], {}, { env }), /Paused: yes \(\/alexein:resume turns it back on\)/);
    const said = await t.main(["sign-in", t.data], {}, { env });
    const [, script, command] = said.match(/`echo <the code> \| node "([^"]+)" (run grok sign-in-code "[^"]+")`/);
    assert.equal(script, SCRIPT);
    // Run as printed, from a shell that names nothing of Grok's: it finds the sign-in waiting.
    const argv = command.split(" ").map((word) => word.replace(/^"|"$/g, ""));
    assert.deepEqual(argv, ["run", "grok", "sign-in-code", t.data]);
    assert.match(await t.main(argv, { code: "not-a-code" }, { env: { HOME: t.tmp } }), /^That is not the code/);
  });

  it("runs its skills and memory tools in the hooks' folder, named as their argument", async () => {
    // Grok fills in ${CLAUDE_PLUGIN_DATA} in a skill's command and the server's arguments, and gives neither a
    // CLAUDE_PLUGIN_DATA of its own.
    const env = { HOME: t.tmp, GROK_SESSION_ID: "01a25c26", ALEXEIN_API_KEY: "" };
    assert.match(await t.main(["pause", t.data], {}, { env }), /paused for Grok Build terminal/);
    assert.ok(fs.existsSync(path.join(t.data, "paused")));
    assert.match(await t.main(["status", t.data], {}, { env }), /^Alexein for Grok Build terminal\n/);
    assert.equal(hooks.HOSTS.grok.client, "grok");
    assert.equal(hooks.HOSTS.grok.tools, true);
  });
});

describe("gemini", () => {
  // Gemini CLI: JSON only on stdout; AfterAgent carries the prompt and the reply.
  it("prints JSON only", async () => {
    const start = JSON.parse(await t.runAs("gemini", "session-start", { session_id: "g1" }));
    assert.equal(start.hookSpecificOutput.hookEventName, "SessionStart");
    const net = network(respond(200, SEARCH));
    const out = JSON.parse(await t.runAs("gemini", "prompt", { session_id: "g1", prompt: QUESTION }, net));
    assert.equal(out.hookSpecificOutput.hookEventName, "BeforeAgent");
  });

  it("takes AfterAgent for the exchange", async () => {
    const b = { session_id: "g1", cwd: "/work/billing" };
    await t.runAs("gemini", "prompt", { ...b, prompt: "short" });
    await t.runAs("gemini", "tool", { ...b, tool_name: "run_shell_command", tool_input: { command: "npm test" } });
    await t.runAs("gemini", "stop", { ...b, prompt: "short", prompt_response: "All green." });
    const exchange = t.state("g1").exchanges[0];
    assert.equal(exchange.assistant, "All green.");
    assert.equal(exchange.work, "Commands run: `npm test`.");
  });

  it("names a key, not a sign-in it does not have, as what turns recall on", async () => {
    const env = { ALEXEIN_API_KEY: "" };
    const start = JSON.parse(await t.runAs("gemini", "session-start", { session_id: "g1" }, t.refuse, env));
    const status = await t.runAs("gemini", "status", {}, t.refuse, env);
    for (const said of [start.hookSpecificOutput.additionalContext, status]) {
      assert.doesNotMatch(said, /gemini sign-in/);
      assert.match(said, /a personal key in ALEXEIN_API_KEY \(or api_key in [^)]+hooks\.json\) turns it on/);
    }
    assert.match(status, /API key: not set\. The memory tools still work through their own sign-in; automatic recall and saving sessions need a personal key in ALEXEIN_API_KEY/);
  });
});

describe("antigravity", () => {
  // Antigravity: camelCase, its request wrapped in tags, a prompt hook on every invocation, the
  // reply only in its transcript.
  it("injects steps and searches once per turn", async () => {
    const net = network(respond(200, SEARCH));
    const payload = {
      conversationId: "a1",
      workspacePaths: ["/work/billing"],
      lastUserInput: `<USER_REQUEST>\n${QUESTION}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>t</ADDITIONAL_METADATA>`,
    };
    const out = JSON.parse(await t.runAs("antigravity", "prompt", payload, net));
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Prefers tabs/);
    assert.equal(net.requests[0].body.query, QUESTION);
    // The same input again within the turn: no second exchange, no second search.
    assert.equal(await t.runAs("antigravity", "prompt", payload), "");
  });

  it("takes tools and its transcript", async () => {
    const transcript = path.join(t.tmp, "transcript.jsonl");
    fs.writeFileSync(
      transcript,
      [
        { type: "USER_INPUT", content: "<USER_REQUEST>\nmake the ledger\n</USER_REQUEST>" },
        { type: "PLANNER_RESPONSE", tool_calls: [{ name: "write_to_file" }] },
        { type: "PLANNER_RESPONSE", content: "Made **ledger.py**." },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
    );
    const b = { conversationId: "a1", workspacePaths: ["/work/billing"] };
    await t.runAs("antigravity", "prompt", { ...b, lastUserInput: "make the ledger" });
    await t.runAs("antigravity", "tool", {
      ...b,
      toolCall: { name: "write_to_file", args: { TargetFile: "/work/billing/ledger.py" } },
    });
    await t.runAs("antigravity", "tool", {
      ...b,
      toolCall: { name: "run_command", args: { CommandLine: "pytest" } },
      error: "exit 1",
    });
    await t.runAs("antigravity", "stop", { ...b, transcriptPath: transcript });
    const exchange = t.state("a1").exchanges[0];
    assert.equal(exchange.user, "make the ledger");
    assert.equal(exchange.assistant, "Made **ledger.py**.");
    assert.equal(exchange.work, "Files changed: ledger.py. Commands run: `pytest` (failed).");
  });
});

describe("opencode and openclaw", () => {
  // Their plugins run the script from in-process hooks: Claude Code's fields in, { additionalContext } out.
  for (const host of ["opencode", "openclaw"]) {
    it(`${host}: gives the lines at session start, and the first search with the prompt`, async () => {
      assert.deepEqual(JSON.parse(await t.runAs(host, "session-start", { session_id: "o1" })), {
        additionalContext: hooks.LINES,
      });
      const net = network(respond(200, SEARCH));
      const out = JSON.parse(await t.runAs(host, "prompt", { session_id: "o1", cwd: "/work/billing", prompt: QUESTION }, net));
      assert.match(out.additionalContext, /Prefers tabs over spaces\./);
      assert.equal(net.requests[0].headers["user-agent"], `alexein-${host}/${hooks.VERSION}`);
    });

    it(`${host}: records the exchange from the stop's reply, and sends a check back as Claude Code's block`, async () => {
      const b = { session_id: "o2", cwd: "/work/billing" };
      await t.runAs(host, "prompt", { ...b, prompt: "short" });
      await t.runAs(host, "tool", { ...b, tool_name: "Bash", tool_input: { command: "npm test" } });
      await t.runAs(host, "stop", { ...b, last_assistant_message: "All green." });
      const exchange = t.state("o2").exchanges[0];
      assert.equal(exchange.assistant, "All green.");
      assert.equal(exchange.work, "Commands run: `npm test`.");
      assert.equal(hooks.render(hooks.HOSTS[host], "stop", "look first"), JSON.stringify({ decision: "block", reason: "look first" }));
    });

    it(`${host}: signs in through the browser, and its memory tools run on the same key`, () => {
      assert.equal(hooks.HOSTS[host].client, host);
      assert.equal(hooks.HOSTS[host].tools, true);
      assert.ok(new hooks.Config({ env: {}, host }).data.endsWith(path.join(".alexein", "hooks", host)));
    });
  }
});

describe("settings", () => {
  it("takes the key from the settings file", async () => {
    const file = path.join(t.tmp, ".config", "alexein", "hooks.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ api_key: KEY, capture: false }));
    const cfg = await withEnv({ HOME: t.tmp }, () => new hooks.Config({ env: { HOME: t.tmp }, host: "cursor" }));
    assert.equal(cfg.key, KEY);
    assert.equal(cfg.capture, false);
    assert.equal(cfg.api, hooks.DEFAULT_API);
  });

  it("finds each agent's data folder", async () => {
    assert.equal(new hooks.Config({ env: { COPILOT_PLUGIN_DATA: "/d/c", CLAUDE_PLUGIN_DATA: "/d/x" }, host: "copilot" }).data, "/d/c");
    // Codex's plugin hooks are given PLUGIN_DATA, its skills run in a shell that names none: one folder for both.
    assert.ok(new hooks.Config({ env: { PLUGIN_DATA: "/d/p" }, host: "codex" }).data.endsWith(path.join(".alexein", "hooks", "codex")));
    assert.ok(new hooks.Config({ env: {}, host: "gemini" }).data.endsWith(path.join(".alexein", "hooks", "gemini")));
  });

  it("does nothing for an unknown host", async () => {
    assert.equal(await t.runAs("emacs", "session-start", {}), "");
  });

  it("names in status where the key goes", async () => {
    await t.runAs("cursor", "session-start", {}, t.refuse, { ALEXEIN_API_KEY: "" });
    const out = await t.runAs("cursor", "status", {}, t.refuse, { ALEXEIN_API_KEY: "" });
    assert.match(out, /Alexein for Grok Build\n/);
    assert.match(out, /ALEXEIN_API_KEY/);
  });

  it("says plainly in a fresh install's status whether it is signed in", async () => {
    // Before any session start: no "unknown" key beside "Saving sessions: on".
    const fresh = await t.runAs("openclaw", "status", {}, t.refuse, { ALEXEIN_API_KEY: "" });
    assert.doesNotMatch(fresh, /unknown/);
    assert.match(fresh, /- API key: not signed in\. /);
    assert.match(fresh, /- Saving sessions: off \(needs a sign-in or an API key\)/);
    assert.match(fresh, /- Automatic recall: off: \/alexein sign-in turns it on/);
    const keyed = await t.runAs("codex", "status");
    assert.doesNotMatch(keyed, /unknown/);
    assert.match(keyed, /- API key: set; Alexein checks it when the next session starts\n/);
    assert.match(keyed, /- Saving sessions: on\n/);
    assert.match(keyed, /- Automatic recall: on once Alexein confirms the key\n/);
  });

  it("names cursor and grok as the console does: Grok Build, and Grok Build terminal", async () => {
    // The console's sign-in card and the key's label (twin-memory-app lib/desktop/request.ts SIGN_IN_CLIENTS).
    assert.equal(hooks.HOSTS.cursor.name, "Grok Build");
    assert.equal(hooks.HOSTS.grok.name, "Grok Build terminal");
    const env = { ALEXEIN_API_KEY: "", SSH_CONNECTION: "1 2 3 4", ALEXEIN_CONSOLE_URL: "http://127.0.0.1:9" };
    assert.match(await t.runAs("cursor", "sign-in", {}, t.refuse, env), /^No browser can open here\. To sign in Grok Build to Alexein,/);
    assert.match(await t.runAs("cursor", "status", {}, t.refuse, env), /^Alexein for Grok Build\n/);
    assert.equal(hooks.addBody("c1", [{ n: 1, assistant: "Done." }], "", hooks.HOSTS.cursor).items[0].author.name, "Grok Build");
  });
});

describe("late transcript", () => {
  // Copilot writes the reply to its transcript a moment after its Stop hook starts.
  it("waits at the stop for the reply", async () => {
    const transcript = path.join(t.tmp, "events.jsonl");
    fs.writeFileSync(transcript, JSON.stringify({ type: "user.message", data: { content: "say mango" } }) + "\n");
    const b = { session_id: "c9", transcript_path: transcript };
    await t.runAs("copilot", "prompt", { ...b, prompt: "say mango" });
    setTimeout(
      () => fs.appendFileSync(transcript, JSON.stringify({ type: "assistant.message", data: { content: "mango" } }) + "\n"),
      300,
    );
    await t.runAs("copilot", "stop", b);
    assert.equal(t.state("c9").exchanges[0].assistant, "mango");
  });

  it("never waits in Claude Code", async () => {
    assert.equal(hooks.HOSTS[hooks.CLAUDE].promptContext, true);
    const transcript = path.join(t.tmp, "empty.jsonl");
    fs.writeFileSync(transcript, "");
    const env = { CLAUDE_PLUGIN_DATA: t.data, CLAUDE_PLUGIN_OPTION_API_KEY: KEY, CLAUDE_PLUGIN_OPTION_API_URL: "https://api.example.test", HOME: t.tmp };
    const started = Date.now();
    await t.main(["stop"], { session_id: "c8", transcript_path: transcript }, { env });
    assert.ok(Date.now() - started < 500);
  });
});

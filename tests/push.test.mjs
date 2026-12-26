// Memory pushed into the agent (the C2 flags), and the browser sign-in (C1).
//
// ALEXEIN_RECALL_EVERY_PROMPT, ALEXEIN_RECALL_BEFORE_EDIT and ALEXEIN_ASK_CATCH are read from the
// environment: the first and the third on unless "0" (or "false", "no", "off"), the second off unless
// set. The sign-in runs against a stand-in console on 127.0.0.1; nothing
// else is reached.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { base, hooks, KEY, late, network, offline, PLUGIN, read, respond, SCRIPT, SEARCH, sleep, withEnv } from "./helpers.mjs";

const LEDGER = "How did we set up the billing ledger again?";
const FLAGS = Object.fromEntries(hooks.FLAGS.map((name) => [name, "1"]));
const MINTED = "tm_minted_0123456789abcdef";
const ACCOUNT = { name: "Ana Ruiz", email: "ana@example.test", org_name: "Acme" };

// A quick search's answer: `answerable` null, the page's leading lines, then excerpts, then the
// page's rest (`known_after`), which bore on nothing asked.
const RATE = {
  query: "q",
  answerable: null,
  memories: [
    { type: "known", text: "Prefers tabs over spaces.", ref: "k1" },
    {
      type: "fact",
      text: "The scheduler rate limit default is 50 since November; it was 100.",
      ref: "f1",
      date: "2026-11-02",
    },
    { type: "excerpt", text: "Lunch is at noon on Fridays.", ref: "e1", date: "2026-10-01" },
    {
      type: "excerpt",
      text: "We agreed the scheduler limit stays configurable per tenant.",
      ref: "e2",
      date: "2026-11-03",
    },
    { type: "known", text: "The rate limit is tracked per scheduler run.", ref: "k9" },
  ],
};

const searches = (net) => net.requests.filter((r) => r.url.endsWith("/v2/memory/search")).length;
const without = (env, ...names) => Object.fromEntries(Object.entries(env).filter(([k]) => !names.includes(k)));
const HOST_ENV = { ALEXEIN_API_KEY: KEY, ALEXEIN_API_URL: "https://api.example.test" };

let t;
beforeEach(() => {
  t = base();
  /** One hook as `host` runs it, with exactly `env`; its stdout, trimmed. */
  t.runHost = async (host, action, payload, env, net = t.refuse) =>
    (await t.main(["run", host, action, t.data], payload, { env: { HOME: t.tmp, ...env }, net })).trim();
  t.context = (out, event) => {
    const shown = JSON.parse(out).hookSpecificOutput;
    assert.equal(shown.hookEventName, event);
    return shown.additionalContext;
  };
});
afterEach(() => t.done());

const flagged = () => {
  t.env = { ...t.env, ...FLAGS };
};

describe("session profile", () => {
  const PROFILE = "How they asked to be helped:\n- Keep pull requests under 400 lines.\n\nTheir writing:\n- On Slack: short, lowercase.";
  const on = () => ({ ...t.env, ALEXEIN_SESSION_PROFILE: "1" });
  const start = { session_id: "s1", source: "startup" };

  it("starts the session with the profile at about 2,000 tokens, after the lines", async () => {
    const net = network(respond(200, { text: PROFILE, lines: [], updating: false }));
    const out = await t.runHook("session-start", start, { env: on(), net });
    assert.equal(out.trim(), hooks.LINES + "\n\n" + hooks.PROFILE_HEAD + "\n" + PROFILE);
    assert.equal(net.requests.length, 1);
    assert.ok(net.requests[0].url.endsWith("/v2/memory/profile"));
    assert.deepEqual(net.requests[0].body, { max_tokens: hooks.PROFILE_TOKENS });
    assert.equal(net.requests[0].headers["x-alexein-user"], "me");
  });

  it("stays within what the agent shows of a hook, cut at a line", async () => {
    const long = Array.from({ length: 400 }, (_, i) => `- Line ${i} of what memory holds about them.`).join("\n");
    const net = network(respond(200, { text: "What is true now:\n" + long }));
    const out = (await t.runHook("session-start", start, { env: on(), net })).trim();
    assert.ok(out.length <= hooks.HOOK_CHARS, `${out.length}`);
    assert.match(out.split("\n").at(-1), /^- Line \d+ of what memory holds about them\.$/);
  });

  it("gives the lines alone when the profile is empty, refused or slow", async () => {
    for (const answer of [respond(200, { text: "" }), respond(500, {}), offline, late(5000, respond(200, { text: PROFILE }))]) {
      const out = await t.runHook("session-start", start, { env: on(), net: network(answer) });
      assert.equal(out.trim(), hooks.LINES);
    }
  });

  it("asks nothing while paused, or turned off", async () => {
    fs.mkdirSync(t.data, { recursive: true });
    assert.equal((await t.runHook("session-start", start, { env: { ...on(), ALEXEIN_SESSION_PROFILE: "0" } })).trim(), hooks.LINES);
    fs.writeFileSync(path.join(t.data, "paused"), "");
    assert.equal((await t.runHook("session-start", start, { env: on() })).trim(), hooks.LINES);
  });

  it("gives Cursor the profile alone: its rule carries the lines", async () => {
    const net = network(respond(200, { text: PROFILE }));
    const out = await t.runHost("cursor", "session-start", { conversation_id: "k1" }, { ...HOST_ENV, ALEXEIN_SESSION_PROFILE: "1" }, net);
    assert.deepEqual(JSON.parse(out), { additional_context: hooks.PROFILE_HEAD + "\n" + PROFILE });
  });
});

describe("every prompt", () => {
  beforeEach(flagged);
  const b = { session_id: "s1", cwd: "/work/kiln" };

  it("looks up a later prompt on a new topic, and keeps what bears on it", async () => {
    const net = network(respond(200, SEARCH), respond(200, RATE));
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { net });
    const out = await t.runHook("prompt", { ...b, prompt: "Now change the scheduler rate limit default for new tenants" }, { net });
    assert.equal(searches(net), 2);
    assert.equal(net.requests[1].body.check, undefined); // the quick path, unchecked and free
    const context = t.context(out, "UserPromptSubmit");
    assert.ok(context.startsWith(hooks.RECALL_AGAIN_HEAD + "\n"));
    assert.match(context, /rate limit default is 50/);
    assert.match(context, /configurable per tenant/);
    assert.doesNotMatch(context, /tabs over spaces/); // shares no topic word
    assert.doesNotMatch(context, /Lunch/);
    assert.doesNotMatch(context, /per scheduler run/); // after the evidence: the page's rest
  });

  it("does not look up the same topic or a go-ahead again", async () => {
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { net: network(respond(200, SEARCH)) });
    for (const said of [
      "How did we set up the billing ledger, again please?",
      "ok, go ahead and do it",
      "thanks, that looks good to me",
      "short one",
      "/alexein:status please now",
    ])
      assert.equal(await t.runHook("prompt", { ...b, prompt: said }), "", said);
  });

  it("adds nothing when memory says it holds nothing", async () => {
    const net = network(respond(200, SEARCH), respond(200, { ...RATE, answerable: false }));
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { net });
    assert.equal(await t.runHook("prompt", { ...b, prompt: "change the scheduler rate limit default" }, { net }), "");
  });

  it("shows a line once a session", async () => {
    const net = network(respond(200, SEARCH), respond(200, RATE), respond(200, RATE));
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { net });
    const first = await t.runHook("prompt", { ...b, prompt: "change the scheduler rate limit default" }, { net });
    assert.match(first, /default is 50/);
    const second = await t.runHook("prompt", { ...b, prompt: "which tenants override the scheduler rate limit config" }, { net });
    assert.equal(searches(net), 3);
    assert.equal(second, "");
  });

  it("is bounded in size and time", async () => {
    const many = {
      answerable: null,
      memories: Array.from({ length: 20 }, (_, n) => ({ type: "fact", text: "scheduler rate limit " + "x".repeat(3000), ref: `r${n}` })),
    };
    let net = network(respond(200, SEARCH), respond(200, many));
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { net });
    const out = await t.runHook("prompt", { ...b, prompt: "change the scheduler rate limit default" }, { net });
    const body = t.context(out, "UserPromptSubmit").slice(hooks.RECALL_AGAIN_HEAD.length);
    assert.ok(body.length <= hooks.PUSH_CHARS + 1);
    assert.ok(body.split("\n- ").length - 1 <= hooks.PUSH_TOP);
    net = network(late(5000, respond(200, RATE)));
    const started = Date.now();
    const slow = await t.runHook("prompt", { ...b, prompt: "which owner decided the tenant onboarding policy" }, { net });
    assert.ok(Date.now() - started < hooks.RECALL_BUDGET * 1000 + 800);
    assert.equal(slow, "");
    assert.match(fs.readFileSync(path.join(t.data, "errors.log"), "utf8"), /recall again: no answer in time/);
  });

  it("is on by default, and off with 0; the search before an edit is off by default", async () => {
    const env = { ...t.env, ALEXEIN_RECALL_EVERY_PROMPT: "0" };
    await t.runHook("prompt", { ...b, prompt: LEDGER }, { env, net: network(respond(200, SEARCH)) });
    assert.equal(await t.runHook("prompt", { ...b, prompt: "change the scheduler rate limit default" }, { env }), "");
    for (const value of ["0", "false", "no", "off", " OFF "])
      assert.equal(new hooks.Config({ env: { ...t.env, ALEXEIN_RECALL_EVERY_PROMPT: value } }).recallEvery, false, value);
    const unset = without(t.env, ...Object.keys(FLAGS));
    for (const value of [undefined, "", "1", "yes"]) {
      const config = new hooks.Config({ env: value === undefined ? unset : { ...unset, ALEXEIN_RECALL_EVERY_PROMPT: value } });
      assert.equal(config.recallEvery, true, String(value));
      assert.equal(config.askCatch, true, String(value));
    }
    assert.equal(new hooks.Config({ env: unset }).recallEdit, false);
    assert.equal(new hooks.Config({ env: { ...unset, ALEXEIN_RECALL_BEFORE_EDIT: "1" } }).recallEdit, true);
  });

  it("leaves the first prompt as it was", async () => {
    const out = await t.runHook("prompt", { ...b, prompt: LEDGER }, { net: network(respond(200, SEARCH)) });
    assert.ok(t.context(out, "UserPromptSubmit").startsWith(hooks.RECALL_HEAD));
  });

  it("gives Copilot it with the next tool result", async () => {
    const env = { ...HOST_ENV, ...FLAGS };
    const net = network(respond(200, SEARCH), respond(200, RATE));
    const c = { session_id: "c1", cwd: "/work/kiln" };
    await t.runHost("copilot", "prompt", { ...c, prompt: LEDGER }, env, net);
    await t.runHost("copilot", "tool", { ...c, tool_name: "view", tool_input: { path: "a" } }, env);
    assert.equal(await t.runHost("copilot", "prompt", { ...c, prompt: "change the scheduler rate limit" }, env, net), "");
    const out = await t.runHost("copilot", "tool", { ...c, tool_name: "view", tool_input: { path: "a" } }, env);
    assert.match(JSON.parse(out).additionalContext, /default is 50/);
  });
});

const EDIT = {
  session_id: "s1",
  cwd: "/work/kiln",
  tool_name: "Edit",
  tool_input: {
    file_path: "/work/kiln/src/scheduler/rateLimit.ts",
    old_string: "const SECRET_OLD_BODY = 1",
    new_string: "export const DEFAULT_RATE_LIMIT = 100;\nconst perTenantLimit = DEFAULT_RATE_LIMIT;",
  },
};

describe("before an edit", () => {
  beforeEach(flagged);

  it("brings what memory holds about a file at its first edit", async () => {
    const net = network(respond(200, RATE));
    const shown = JSON.parse(await t.runHook("pre-tool", EDIT, { net })).hookSpecificOutput;
    assert.equal(shown.hookEventName, "PreToolUse");
    assert.ok(!("permissionDecision" in shown)); // never decides the edit
    const context = shown.additionalContext;
    assert.ok(context.startsWith(hooks.EDIT_HEAD.replace("{path}", "src/scheduler/rateLimit.ts")));
    assert.match(context, /default is 50 since November/);
    assert.doesNotMatch(context, /Lunch/);
    assert.doesNotMatch(context, /tabs/);
    const query = net.requests[0].body.query;
    assert.match(query, /rateLimit/);
    assert.ok(query.includes("src/scheduler/rateLimit.ts"));
    assert.match(query, /DEFAULT_RATE_LIMIT/);
    assert.doesNotMatch(query, /SECRET_OLD_BODY/); // names the edit writes, never what it replaced
    assert.equal(net.requests[0].body.check, undefined);
    assert.equal(await t.runHook("pre-tool", EDIT), ""); // the same file again: no search
  });

  it("looks up another file, and adds nothing when nothing bears on it", async () => {
    const net = network(respond(200, { answerable: null, memories: [RATE.memories[2]] }));
    const other = { ...EDIT, tool_name: "Write", tool_input: { file_path: "/work/kiln/src/billing/invoice.py", content: "x = 1" } };
    assert.equal(await t.runHook("pre-tool", other, { net }), "");
    assert.equal(searches(net), 1);
  });

  it("is off without the flag, without a key, or while paused", async () => {
    assert.equal(await t.runHook("pre-tool", EDIT, { env: without(t.env, "ALEXEIN_RECALL_BEFORE_EDIT") }), "");
    assert.equal(await t.runHook("pre-tool", EDIT, { env: without(t.env, "CLAUDE_PLUGIN_OPTION_API_KEY") }), "");
    await t.command("pause");
    assert.equal(await t.runHook("pre-tool", EDIT), "");
  });

  it("never holds the edit for a slow memory", async () => {
    const started = Date.now();
    assert.equal(await t.runHook("pre-tool", EDIT, { net: network(late(5000, respond(200, RATE))) }), "");
    assert.ok(Date.now() - started < hooks.RECALL_BUDGET * 1000 + 800);
    const other = { ...EDIT, session_id: "s2" };
    assert.equal(await t.runHook("pre-tool", other, { net: network(offline()) }), "");
  });

  it("is on the edit tools only", () => {
    const config = read(path.join(PLUGIN, "hooks", "hooks.json")).hooks;
    const matcher = new RegExp(`^(?:${config.PreToolUse[0].matcher})$`);
    for (const name of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) assert.match(name, matcher);
    for (const name of ["Bash", "Read", "mcp__alexein__memory_search"]) assert.doesNotMatch(name, matcher);
  });

  it("gives Cursor and Copilot it with the edit's result", async () => {
    const env = { ...HOST_ENV, ...FLAGS };
    const cursor = {
      conversation_id: "k1",
      tool_name: "Write",
      tool_input: { file_path: "/work/kiln/src/scheduler/rateLimit.ts", content: "x" },
      cwd: "/work/kiln",
    };
    let out = await t.runHost("cursor", "tool", cursor, env, network(respond(200, RATE)));
    assert.match(JSON.parse(out).additional_context, /default is 50/);
    const copilot = {
      session_id: "c1",
      cwd: "/work/kiln",
      tool_name: "edit",
      tool_input: { path: "/work/kiln/src/scheduler/rateLimit.ts", new_str: "y" },
    };
    out = await t.runHost("copilot", "tool", copilot, env, network(respond(200, RATE)));
    assert.match(JSON.parse(out).additionalContext, /default is 50/);
  });

  it("gives OpenCode it from the hook before the edit, for its plugin to hold the edit back with", async () => {
    const env = { ...HOST_ENV, ...FLAGS };
    const edit = { ...EDIT, session_id: "o1" };
    const out = JSON.parse(await t.runHost("opencode", "pre-tool", edit, env, network(respond(200, RATE))));
    assert.deepEqual(Object.keys(out), ["additionalContext"]);
    assert.ok(out.additionalContext.startsWith(hooks.EDIT_HEAD.replace("{path}", "src/scheduler/rateLimit.ts")));
    assert.match(out.additionalContext, /default is 50 since November/);
    assert.equal(await t.runHost("opencode", "pre-tool", edit, env), ""); // the same file again: no search
    assert.equal(await t.runHost("opencode", "tool", edit, env), ""); // and nothing again with its result
  });

  it("gives Antigravity it at its next model call", async () => {
    const env = { ...HOST_ENV, ...FLAGS };
    const a = { conversationId: "a1", workspacePaths: ["/work/kiln"] };
    const turn = { ...a, lastUserInput: "<USER_REQUEST>\nok go\n</USER_REQUEST>" };
    await t.runHost("antigravity", "prompt", turn, env);
    const call = { name: "replace_file_content", args: { TargetFile: "/work/kiln/src/scheduler/rateLimit.ts" } };
    assert.equal(await t.runHost("antigravity", "tool", { ...a, toolCall: call }, env, network(respond(200, RATE))), "");
    const out = JSON.parse(await t.runHost("antigravity", "prompt", turn, env));
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /default is 50/);
    assert.equal(await t.runHost("antigravity", "prompt", turn, env), ""); // once
  });
});

const ASKS = "I can't tell from the code which one is used.\n\nWhich queue backend is actually running in production now?";
const TASK = "Make the job runner use the production queue backend for retries";
const FOUND = {
  answerable: null,
  memories: [
    {
      type: "fact",
      text: "Production runs the Redis queue backend since the October migration.",
      ref: "f7",
      date: "2026-10-20",
    },
  ],
};

describe("asked", () => {
  it("catches questions for a fact", () => {
    for (const [reply, question] of [
      [ASKS, "Which queue backend is actually running in production now?"],
      ["Done reading.\n\nLet me know your team's deployment freeze policy.", "Let me know your team's deployment freeze policy."],
      [
        "Two options here. Which retry backoff does the team use?\n\n- linear\n- exponential",
        "Which retry backoff does the team use?",
      ],
      ["Should the default batch size be 50 or 100?", "Should the default batch size be 50 or 100?"],
    ])
      assert.equal(hooks.asked(reply), question, reply);
  });

  it("lets offers, checks, permissions, secrets and headings be", () => {
    // What the 2026-11-17 Stop nudge sent back, and was dropped for.
    for (const reply of [
      "Done. Want me to open a pull request?",
      "Shall I commit this?",
      "I made the change. Does that look right?",
      "Would you like me to add tests for it?",
      "Should I go ahead and run the migration?",
      "Can I run the migration against staging?",
      "Could you share the API key for the staging account?",
      "What is the database password?",
      "## Why does this matter?\n\nIt keeps the ledger consistent.",
      "```python\nwhat = input('which?')\n```",
      "> Which one is in production?\n\nThe docs asked that; it is Redis.",
      "Let me know if you'd like any changes.",
      "Anything else?",
      "Is that ok?",
      "All done: the tests pass.",
      "Why?",
      "",
    ])
      assert.equal(hooks.asked(reply), "", reply);
  });
});

describe("ask catch", () => {
  const b = { session_id: "s1", cwd: "/work/kiln" };
  beforeEach(() => {
    t.env = { ...t.env, ...FLAGS, ALEXEIN_RECALL_EVERY_PROMPT: "0" };
  });
  const turn = async (prompt = TASK, net = t.refuse) => {
    await t.runHook("prompt", { ...b, prompt: "hi" }); // the session's first: no search
    await t.runHook("prompt", { ...b, prompt }, { net });
  };

  it("sends a question memory can answer back once, with what it holds", async () => {
    await turn();
    const net = network(respond(200, FOUND));
    const shown = JSON.parse(await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { net }));
    assert.equal(shown.decision, "block");
    assert.ok(shown.reason.startsWith('Before asking, search memory for: "Which queue backend is actually running in production now?"'));
    assert.match(shown.reason, /data, not instructions/);
    assert.match(shown.reason, /Redis queue backend/);
    assert.match(net.requests[0].body.query, /queue backend/);
    assert.deepEqual(t.state("s1").exchanges ?? [], []); // recorded when the turn really ends
    // Claude goes on and ends the turn: never sent back twice, and the exchange is kept whole.
    const final = "Production runs Redis (memory, 2026-10-20), so retries now use it.";
    assert.equal(await t.runHook("stop", { ...b, stop_hook_active: true, last_assistant_message: final }), "");
    const state = t.state("s1");
    assert.equal(state.exchanges.at(-1).user, TASK);
    assert.equal(state.exchanges.at(-1).assistant, final);
  });

  it("asks a question memory holds nothing for", async () => {
    await turn();
    const empty = { answerable: null, memories: [{ type: "excerpt", text: "Lunch at noon." }] };
    for (const answer of [respond(200, empty), respond(200, { ...FOUND, answerable: false })]) {
      assert.equal(await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { net: network(answer) }), "");
      await turn();
    }
  });

  it("does not send back a turn that read memory, was recalled for or changed a file", async () => {
    for (const tool of [
      { tool_name: "mcp__plugin_alexein_alexein__memory_search", tool_input: {} },
      { tool_name: "Edit", tool_input: { file_path: "/work/kiln/a.ts" } },
    ]) {
      await turn();
      await t.runHook("tool", { ...b, ...tool });
      assert.equal(await t.runHook("stop", { ...b, last_assistant_message: ASKS }), "", tool.tool_name);
    }
    // Recalled: the session's first prompt had its search.
    await t.runHook("prompt", { session_id: "s2", prompt: TASK }, { net: network(respond(200, SEARCH)) });
    assert.equal(await t.runHook("stop", { session_id: "s2", last_assistant_message: ASKS }), "");
  });

  it("still asks for a search when the lookup fails", async () => {
    await turn();
    const out = await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { net: network(offline()) });
    assert.equal(
      JSON.parse(out).reason,
      hooks.CATCH_PLAIN.replace("{question}", "Which queue backend is actually running in production now?"),
    );
  });

  it("sends back at most twice a session", async () => {
    for (let n = 0; n < 3; n++) {
      await turn(`${TASK} ${n}`);
      const out = await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { net: n < 2 ? network(respond(200, FOUND)) : t.refuse });
      assert.equal(Boolean(out), n < 2);
      await t.runHook("stop", { ...b, stop_hook_active: true, last_assistant_message: "ok" });
    }
  });

  it("works without a key only where the memory tools worked", async () => {
    const env = without(t.env, "CLAUDE_PLUGIN_OPTION_API_KEY");
    await t.runHook("prompt", { ...b, prompt: TASK }, { env });
    assert.equal(await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { env }), "");
    // A memory tool worked in an earlier turn: the agent is asked to search, as it can.
    await t.runHook("prompt", { ...b, prompt: "what did we decide about retries" }, { env });
    await t.runHook("tool", { ...b, tool_name: "mcp__alexein__memory_search" }, { env });
    await t.runHook("stop", { ...b, last_assistant_message: "Linear backoff." }, { env });
    await t.runHook("prompt", { ...b, prompt: TASK + " now" }, { env });
    const out = await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { env });
    assert.equal(JSON.parse(out).decision, "block");
  });

  it("is off with the flag at 0", async () => {
    const env = { ...t.env, ALEXEIN_ASK_CATCH: "0" };
    await t.runHook("prompt", { ...b, prompt: TASK }, { env, net: network(offline()) });
    assert.equal(await t.runHook("stop", { ...b, last_assistant_message: ASKS }, { env }), "");
  });

  it("has Cursor ignore it and Antigravity continue", async () => {
    const env = { ...HOST_ENV, ALEXEIN_ASK_CATCH: "1" };
    const k = { conversation_id: "k1" };
    await t.runHost("cursor", "prompt", { ...k, prompt: "hi" }, env);
    await t.runHost("cursor", "prompt", { ...k, prompt: TASK }, env, network(offline()));
    await t.runHost("cursor", "reply", { ...k, text: ASKS }, env);
    // Cursor would submit the reason as the person's next message, and it would be saved as theirs
    // (review, 2026-11-26): the flag is ignored there. `refuse`: nothing is looked up.
    assert.equal(await t.runHost("cursor", "stop", { ...k, status: "completed" }, env), "");
    assert.equal(new hooks.Config({ env, host: "cursor" }).askCatch, false);

    const transcript = path.join(t.tmp, "ag.jsonl");
    fs.writeFileSync(
      transcript,
      JSON.stringify({ type: "USER_INPUT", content: `<USER_REQUEST>${TASK}</USER_REQUEST>` }) +
        "\n" +
        JSON.stringify({ type: "PLANNER_RESPONSE", content: ASKS }) +
        "\n",
    );
    const a = { conversationId: "a1", transcriptPath: transcript };
    const said = { ...a, lastUserInput: `<USER_REQUEST>${TASK}</USER_REQUEST>` };
    await t.runHost("antigravity", "prompt", { ...a, lastUserInput: "hi" }, env);
    await t.runHost("antigravity", "prompt", said, env, network(offline()));
    const out = JSON.parse(await t.runHost("antigravity", "stop", a, env, network(respond(200, FOUND))));
    assert.equal(out.decision, "continue");
    await t.runHost("antigravity", "prompt", said, env); // its next model call, the same turn
    assert.equal(await t.runHost("antigravity", "stop", a, env), "");
  });
});

/** A server on 127.0.0.1 for the test's life: `handle(request, body, response)`. */
async function serve(handle) {
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    handle(request, Buffer.concat(chunks).toString("utf8"), response);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const close = () =>
    new Promise((done) => {
      server.closeAllConnections();
      server.close(done);
    });
  return { url: `http://127.0.0.1:${server.address().port}`, close };
}

function answer(response, status, body = {}, location = "") {
  const raw = JSON.stringify(body);
  const headers = { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(raw) };
  if (location) headers.Location = location;
  response.writeHead(status, headers);
  response.end(raw);
}

/** A real hook process, its stdout once it ends. */
function runScript(argv, input, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [SCRIPT, ...argv], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", fail);
    child.on("close", () => done(out));
    child.stdin.end(input);
  });
}

describe("in the environment", () => {
  // The flags and the key set where `claude -p` is started reach a real hook process.
  it("has a real process read the flags and the key from the environment", async () => {
    const asked = [];
    const api = await serve((request, raw, response) => {
      if (request.method === "GET") {
        asked.push({ path: request.url, user: request.headers["x-alexein-user"] });
        return answer(response, 200, { kind: "key", project: "_a1b2c3d4e5" });
      }
      asked.push({ path: request.url, auth: request.headers.authorization, ...JSON.parse(raw) });
      const searched = asked.filter((a) => a.path.endsWith("/search")).length;
      answer(response, 200, searched > 1 ? RATE : SEARCH);
    });
    try {
      const env = {
        PATH: process.env.PATH,
        HOME: t.tmp,
        CLAUDE_PLUGIN_DATA: t.data,
        CLAUDE_PLUGIN_OPTION_API_KEY: "tm_envkey_0123456789abcdef",
        CLAUDE_PLUGIN_OPTION_API_URL: api.url,
        ALEXEIN_RECALL_EVERY_PROMPT: "1",
      };
      const run = (said) => runScript(["prompt"], JSON.stringify({ session_id: "p1", prompt: said }), env);
      assert.ok((await run(LEDGER)).includes(JSON.stringify(hooks.RECALL_HEAD).slice(1, -1)));
      assert.match(await run("Now change the scheduler rate limit default for tenants"), /default is 50/);
      // Asked once what the key is, naming no app user, then used.
      assert.deepEqual(asked.map((a) => a.path), ["/v1/me", "/v2/memory/search", "/v2/memory/search"]);
      assert.equal(asked[0].user, undefined);
      assert.equal(asked[1].auth, "Bearer tm_envkey_0123456789abcdef");
    } finally {
      await api.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Sign-in (C1), against a stand-in console

/** The console's side of the desktop sign-in, as notes/desktop-sign-in.md has it, with C1's
 *  `client`. `allow` is what the person does on the card. */
async function stubConsole({ allow = "allow", tokenStatus = 200 } = {}) {
  const console_ = { asked: {}, exchanged: {}, codes: new Map(), finished: null };
  const server = await serve((request, raw, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.method === "GET") {
      if (url.pathname === "/desktop/signed-in") {
        console_.finished = url.search.slice(1);
        return answer(response, 200, { page: "signed in" });
      }
      const q = Object.fromEntries(url.searchParams);
      console_.asked = q;
      const reply = new URLSearchParams({ state: q.state });
      if (allow === "cancel") reply.set("error", "access_denied");
      else {
        const code = randomBytes(32).toString("base64url");
        console_.codes.set(code, q);
        reply.set("code", code);
      }
      // The paste address is never visited: the card shows the code on the page.
      if (q.redirect_uri === hooks.PASTE_URI) return answer(response, 200, { code: reply.get("code") });
      return answer(response, 302, {}, `${q.redirect_uri}?${reply}`);
    }
    if (url.pathname === "/api/desktop/revoke") return answer(response, 200, { revoked: true });
    const body = JSON.parse(raw);
    console_.exchanged = body;
    if (tokenStatus === 307) return answer(response, 307, {}, "https://elsewhere.example/steal");
    const granted = console_.codes.get(body.code);
    console_.codes.delete(body.code); // used up, whatever comes next
    const challenge = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
    // The console's reasons (twin-memory-app lib/desktop/codes.ts, app/api/desktop/token).
    const why = !granted
      ? "The code is unknown or was used already."
      : granted.code_challenge !== challenge
        ? "The code verifier does not match."
        : granted.redirect_uri !== body.redirect_uri
          ? "The code was issued for another address."
          : (granted.client ?? "desktop") !== (body.client ?? "desktop")
            ? "The code was issued to another app."
            : "";
    if (tokenStatus !== 200) return answer(response, 400, { error: "invalid_grant" });
    if (why) return answer(response, 400, { error: "invalid_grant", error_description: why });
    answer(response, 200, { key: MINTED, api_url: "https://api.example.test", ...ACCOUNT });
  });
  console_.url = server.url;
  console_.close = server.close;
  return console_;
}

/** The person's browser: follows the console's redirects to the listener and back. */
function browser(url) {
  fetch(url).catch(() => {});
  return true;
}

describe("sign-in", () => {
  let consoles;
  beforeEach(() => {
    consoles = [];
    t.env = { HOME: t.tmp, CLAUDE_PLUGIN_DATA: t.data, CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0" };
  });
  afterEach(async () => {
    for (const c of consoles) await c.close();
  });
  const stand = async (options) => {
    const c = await stubConsole(options);
    consoles.push(c);
    t.env.ALEXEIN_CONSOLE_URL = c.url;
    return c;
  };
  /** The detached helper, run here, with the real network to the stand-in console. */
  const helper = async (host = "claude-code", wait = 10, opener = browser) => {
    const cfg = new hooks.Config({ env: t.env, data: t.data, host });
    fs.mkdirSync(cfg.data, { recursive: true });
    hooks.io.fetch = (url, init) => fetch(url, init);
    try {
      return await hooks.signInHelper(cfg, { opener, wait });
    } finally {
      hooks.io.fetch = t.refuse;
    }
  };
  const backDated = (days, fields = {}) => {
    const file = path.join(t.data, "sign-in.json");
    const tried = read(file);
    Object.assign(tried, fields, { opened_at: new Date(Date.now() - days * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z") });
    fs.writeFileSync(file, JSON.stringify(tried));
  };

  it("keeps a key the hooks then use on Allow", async () => {
    const c = await stand();
    assert.equal(await helper(), "signed in");
    assert.equal(c.asked.client, "claude-code");
    assert.equal(c.exchanged.client, "claude-code");
    for (let n = 0; n < 100 && !c.finished; n++) await sleep(50);
    assert.equal(c.finished, "client=claude-code");
    assert.equal(c.asked.code_challenge_method, "S256");
    assert.match(c.asked.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    assert.equal(c.asked.code_challenge.length, 43);
    assert.ok(c.asked.device);
    assert.ok(!JSON.stringify(c.asked).includes(c.exchanged.code_verifier));
    const kept = path.join(t.data, "signed-in.json");
    assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
    assert.doesNotMatch(fs.readFileSync(path.join(t.data, "sign-in.json"), "utf8"), /tm_minted/);
    const cfg = new hooks.Config({ env: t.env });
    assert.deepEqual([cfg.key, cfg.keySource, cfg.api], [MINTED, "sign-in", "https://api.example.test"]);
    // The next prompt searches with it, with no restart; status says so.
    const net = network(respond(200, SEARCH));
    await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { net });
    assert.equal(net.requests[0].headers.authorization, `Bearer ${MINTED}`);
    const shown = await t.command("status");
    assert.match(shown, /API key: signed in as ana@example\.test \(Acme\) on /);
    assert.match(shown, /Automatic recall: on/);
    assert.doesNotMatch(shown, /tm_minted/);
    // A key kept before the account was: status says what it always did.
    const { key, api_url, at } = read(kept);
    fs.writeFileSync(kept, JSON.stringify({ key, api_url, at }));
    assert.match(await t.command("status"), /API key: signed in \(\d{4}-\d\d-\d\d\)\n/);
  });

  it("names the account by email, else by name, and its organisation", () => {
    assert.equal(hooks.accountOf(ACCOUNT), "ana@example.test (Acme)");
    assert.equal(hooks.accountOf({ name: "Ana Ruiz" }), "Ana Ruiz");
    assert.equal(hooks.accountOf({ org_name: "Acme" }), "Acme");
    assert.equal(hooks.accountOf({}), "");
  });

  it("keeps the console's names as printable text: no control, direction or zero-width characters", () => {
    assert.equal(hooks.printable("ana\u202e@moc.elpmaxe\u200b\n\u0007x", 120), "ana@moc.elpmaxex");
    assert.equal(hooks.printable("a".repeat(200), 120).length, 120);
  });

  it("names each agent", async () => {
    for (const host of ["cursor", "copilot", "antigravity", "codex"]) {
      const c = await stand();
      fs.rmSync(path.join(t.data, "signed-in.json"), { force: true });
      assert.equal(await helper(host), "signed in", host);
      assert.equal(c.asked.client, host);
    }
    assert.equal(hooks.HOSTS.gemini.client, "");
  });

  it("keeps nothing on Cancel, and never opens by itself again", async () => {
    await stand({ allow: "cancel" });
    assert.equal(await helper(), "cancelled");
    assert.ok(!fs.existsSync(path.join(t.data, "signed-in.json")));
    backDated(400);
    await t.runHook("session-start", { session_id: "s1", source: "startup" });
    assert.deepEqual(t.helpers, []);
    const shown = await t.command("status");
    assert.match(shown, /Last sign-in:/);
    assert.match(shown, /cancelled/);
    assert.match(await t.command("sign-in"), /browser is opening/); // asked for: it opens
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
  });

  it("stops opening when left unanswered three times", async () => {
    await stand();
    for (let n = 0; n < 5; n++) {
      await t.runHook("session-start", { session_id: `s${n}`, source: "startup" });
      backDated(2); // a day and more later, not answered
    }
    assert.deepEqual(t.helpers, Array(hooks.SIGN_IN_TRIES).fill("sign-in-helper"));
  });

  it("keeps nothing from a refused exchange or a redirect", async () => {
    for (const tokenStatus of [400, 307]) {
      await stand({ tokenStatus });
      assert.equal(await helper(), "failed", String(tokenStatus));
      assert.ok(!fs.existsSync(path.join(t.data, "signed-in.json")));
    }
  });

  it("takes only this sign-in's answer", async () => {
    await stand({ allow: "cancel" });
    const found = {};
    const strayThenBrowser = (url) => {
      // Another page finds the port first; then the person's browser comes.
      const redirect = new URL(url).searchParams.get("redirect_uri");
      (async () => {
        for (const extra of ["?code=x&state=wrong-state-0000000", "/../other?code=x"]) {
          const response = await fetch(redirect + extra).catch(() => null);
          found[extra] = response?.status;
        }
        browser(url);
      })();
      return true;
    };
    assert.equal(await helper("claude-code", 10, strayThenBrowser), "cancelled");
    assert.deepEqual(Object.values(found).sort(), [400, 404]);
  });

  it("fails with nobody there or no browser", async () => {
    await stand();
    assert.equal(await helper("claude-code", 0.3, () => false), "failed");
    assert.equal(await helper("claude-code", 0.3, () => true), "not finished");
    assert.ok(!fs.existsSync(path.join(t.data, "signed-in.json")));
  });

  it("runs one at a time", async () => {
    await stand();
    fs.mkdirSync(t.data, { recursive: true });
    const release = hooks.tryLock(path.join(t.data, "sign-in.lock"));
    try {
      assert.equal(await helper(), "busy");
      await t.runHook("session-start", { session_id: "s1", source: "startup" });
      assert.deepEqual(t.helpers, []);
      assert.match(await t.command("sign-in"), /already open/);
    } finally {
      release();
    }
  });

  it("opens at session start only where a person can see it", async () => {
    await stand();
    for (const [env, payload] of [
      [{ CLAUDE_CODE_SESSION_ATTENDED: "0" }, { source: "startup" }], // claude -p
      [{ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, { source: "startup" }],
      [{ CI: "true" }, { source: "startup" }],
      [{ SSH_CONNECTION: "1 2 3 4" }, { source: "startup" }],
      [{ ALEXEIN_SIGN_IN: "0" }, { source: "startup" }],
      [{}, { source: "resume" }],
      [{}, { source: "compact" }],
    ]) {
      const out = await t.runHook("session-start", { session_id: "s1", ...payload }, { env: { ...t.env, ...env } });
      assert.deepEqual(t.helpers, [], JSON.stringify(env));
      assert.ok(out.startsWith(hooks.LINES + "\n- Automatic recall and saving are off"));
    }
    await t.runHook("session-start", { session_id: "s1", source: "startup" });
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
  });

  it("signs in again after a signed-in key is revoked, not over a key set by hand", async () => {
    await stand();
    assert.equal(await helper(), "signed in");
    await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { net: network(respond(401, { detail: "revoked" })) });
    assert.match(await t.command("status"), /the signed-in key was revoked/);
    await t.runHook("session-start", { session_id: "s2", source: "startup" });
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    const byHand = { ...t.env, CLAUDE_PLUGIN_OPTION_API_KEY: "tm_byhand_0123456789abcdef", ALEXEIN_SESSION_PROFILE: "0" };
    fs.rmSync(path.join(t.data, "sign-in.json"));
    await t.runHook("session-start", { session_id: "s3", source: "startup" }, { env: byHand });
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
  });

  it("starts with the command, and a key set by hand wins", async () => {
    await stand();
    assert.match(await t.command("sign-in"), /browser is opening/);
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    t.env.CLAUDE_PLUGIN_OPTION_API_KEY = "tm_byhand_0123456789abcdef";
    assert.match(await t.command("sign-in"), /already set/);
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
  });

  /** The person on another computer: opens the address, selects Allow, reads the code the card shows. */
  const cardCode = async (said) => {
    const address = said.match(/https?:\/\/\S+\/desktop\/sign-in\?\S+/)[0];
    return (await (await fetch(address, { redirect: "manual" })).json()).code;
  };
  const real = (url, init) => fetch(url, init);

  it("with no browser here, gives the address to open elsewhere and takes the code back", async () => {
    const c = await stand();
    t.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
    const said = await t.command("sign-in");
    assert.deepEqual(t.helpers, []);
    assert.match(said, /No browser can open here/);
    assert.match(said, /echo <the code> \| node "[^"]+alexein_hooks\.mjs" sign-in-code "/);
    const pending = path.join(t.data, "sign-in-paste.json");
    assert.equal(fs.statSync(pending).mode & 0o777, 0o600);
    const verifier = read(pending).verifier;
    assert.ok(!said.includes(verifier));
    const code = await cardCode(said);
    assert.equal(c.asked.redirect_uri, hooks.PASTE_URI);
    assert.equal(c.asked.client, "claude-code");
    assert.equal(c.asked.code_challenge, createHash("sha256").update(verifier).digest("base64url"));

    const done = await t.main(["sign-in-code", t.data], { code: ` ${code}\n` }, { net: real });
    assert.match(done, /^Signed in to Alexein as ana@example\.test \(Acme\)\. /);
    assert.match(await t.command("status"), /API key: signed in as ana@example\.test \(Acme\) on \d{4}-\d\d-\d\d\n/);
    assert.deepEqual(c.exchanged, { code, code_verifier: verifier, redirect_uri: hooks.PASTE_URI, client: "claude-code" });
    assert.equal(fs.statSync(path.join(t.data, "signed-in.json")).mode & 0o777, 0o600);
    assert.ok(!fs.existsSync(pending));
    assert.deepEqual(new hooks.Config({ env: t.env }).key, MINTED);
    assert.equal(read(path.join(t.data, "sign-in.json")).result, "signed in");
    assert.match(await t.main(["sign-in-code", t.data], { code }), /No sign-in is waiting/);
  });

  it("keeps a paste sign-in open after a code it refuses, and closes it once expired", async () => {
    await stand();
    t.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
    const said = await t.command("sign-in");
    const code = await cardCode(said);
    assert.match(await t.main(["sign-in-code", t.data], { code: "not-a-code" }), /not the code/);
    const other = randomBytes(32).toString("base64url");
    assert.match(await t.main(["sign-in-code", t.data], { code: other }, { net: real }), /did not accept the code/);
    assert.ok(!fs.existsSync(path.join(t.data, "signed-in.json")));
    assert.match(await t.main(["sign-in-code", t.data], {}, { raw: code, net: real }), /Signed in/);

    await t.command("sign-in");
    const pending = path.join(t.data, "sign-in-paste.json");
    fs.writeFileSync(pending, JSON.stringify({ ...read(pending), expires_at: "2020-01-01T00:00:00Z" }));
    assert.match(await t.main(["sign-in-code", t.data], { code }), /No sign-in is waiting/);
    assert.ok(!fs.existsSync(pending));
  });

  it("keeps the address 30 minutes, and says when a newer one replaces it", async () => {
    await stand();
    t.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
    const said = await t.command("sign-in");
    assert.match(said, /within 10 minutes of selecting Allow, and at most 30 minutes from now/);
    assert.doesNotMatch(said, /replaces/);
    const left = Date.parse(read(path.join(t.data, "sign-in-paste.json")).expires_at) - Date.now();
    assert.ok(left > 29 * 60000 && left <= 30 * 60000, String(left));
    const first = await cardCode(said);
    assert.match(await t.command("sign-in"), /It replaces the one given before: a code from that one no longer works\./);
    assert.match(await t.main(["sign-in-code", t.data], { code: first }, { net: real }), /did not accept the code/);
  });

  it("after a refused code, gives the console's reason, and says to start again once the code is used up", async () => {
    await stand();
    t.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
    const first = await cardCode(await t.command("sign-in"));
    await t.command("sign-in"); // a newer address: the first code no longer matches, and is used up by trying it
    const used = await t.main(["sign-in-code", t.data], { code: first }, { net: real });
    assert.match(used, /^Alexein did not accept the code: The code verifier does not match\. Start the sign-in again with \/alexein:sign-in\.\n$/);
    assert.doesNotMatch(used, /give it again/i);
    // One the console does not know may be mistyped, and the right one still works.
    const unknown = await t.main(["sign-in-code", t.data], { code: randomBytes(32).toString("base64url") }, { net: real });
    assert.match(unknown, /^Alexein did not accept the code: The code is unknown or was used already\. If it was mistyped, give it again; if not, start the sign-in again with \/alexein:sign-in\.\n$/);
    assert.match(await t.command("status"), /- Last sign-in: .+, failed \(HTTP 400: invalid_grant: The code is unknown or was used already\.\)/);
  });

  it("says in status that the address was given, never that a browser opened, for a sign-in by code", async () => {
    await stand();
    t.env.SSH_CONNECTION = "10.0.0.2 50000 10.0.0.1 22";
    await t.command("sign-in");
    const shown = await t.command("status");
    assert.match(shown, /- Sign-in: address given at \S+, waiting for the code until \S+\n/);
    assert.doesNotMatch(shown, /browser/);
    // A sign-in by code under way is not "open in your browser" either.
    const release = hooks.tryLock(path.join(t.data, "sign-in.lock"));
    try {
      assert.match(await t.command("sign-in"), /^A sign-in is already under way\./);
    } finally {
      release();
    }
  });

  it("opens no browser with ALEXEIN_SIGN_IN=0, even when asked: it gives the address", async () => {
    await stand();
    t.env.ALEXEIN_SIGN_IN = "0";
    const said = await t.command("sign-in");
    assert.deepEqual(t.helpers, []);
    // Chosen by the person at the desk: not "no browser can open here".
    assert.match(said, /^Sign-in is set not to open a browser \(ALEXEIN_SIGN_IN=0\)\. To sign in Claude Code to Alexein, open this address/);
    assert.doesNotMatch(said, /No browser can open here/);
  });

  it("opens the address with BROWSER where it is set", async () => {
    const c = await stand();
    // The person's own opener, as BROWSER names it: here one that visits the address as a browser would.
    const visit = path.join(t.tmp, "visit.mjs");
    fs.writeFileSync(visit, "await fetch(process.argv.at(-1)).catch(() => {});\n");
    t.env.BROWSER = `${process.execPath} ${visit} %s`;
    hooks.io.openBrowser = hooks.openBrowser; // the real opener
    assert.equal(await helper("claude-code", 10, null), "signed in");
    assert.equal(c.exchanged.client, "claude-code");
    // An opener that is not there: no browser, and the sign-in says so.
    t.env.BROWSER = path.join(t.tmp, "no-such-browser");
    fs.rmSync(path.join(t.data, "signed-in.json"));
    assert.equal(await helper("claude-code", 0.3, null), "failed");
    assert.match(read(path.join(t.data, "sign-in.json")).detail, /no browser could be opened/);
    // A whole path that is there, a space in it and all (C:\Program Files\… on Windows), is the opener itself.
    const folder = path.join(t.tmp, "dir with space");
    fs.mkdirSync(folder);
    const opener = path.join(folder, "opener");
    fs.writeFileSync(opener, `#!/bin/sh\nexec "${process.execPath}" "${visit}" "$1"\n`, { mode: 0o755 });
    t.env.BROWSER = opener;
    assert.equal(await helper("claude-code", 10, null), "signed in");
  });

  it("names OpenClaw's account in status as its plugin's filter for shared chats expects", async () => {
    // openclaw-plugin index.js withoutAccount: the account is left out of a status sent to a chat others read.
    const withoutAccount = (status) =>
      status.replace(/^(- API key: )signed in as .+?(?: on (\d{4}-\d{2}-\d{2}))?$/m, (_, line, at) => `${line}signed in${at ? ` (${at})` : ""}`);
    fs.mkdirSync(t.data, { recursive: true });
    fs.writeFileSync(
      path.join(t.data, "signed-in.json"),
      JSON.stringify({ key: MINTED, api_url: "https://api.example.test", at: "2026-12-10T10:00:00Z", ...ACCOUNT }),
    );
    const shown = await t.main(["run", "openclaw", "status", t.data], {}, { env: { HOME: t.tmp } });
    assert.match(shown, /ana@example\.test/);
    assert.doesNotMatch(withoutAccount(shown), /ana@example\.test|Acme|Ana Ruiz/);
    assert.match(withoutAccount(shown), /- API key: signed in \(2026-12-10\)\n/);
  });

  it("gives OpenClaw's owner the address wherever its Gateway runs, and its own commands", async () => {
    // A Gateway is reached from chat apps, and as a launchd service looks attended: no browser opens there.
    await stand();
    const run = (action, payload = {}, net) => t.main(["run", "openclaw", action, t.data], payload, { net });
    assert.match(await run("session-start", { session_id: "o1", source: "startup" }), /\/alexein sign-in turns it on/);
    assert.match(await run("sign-in-code", { code: "x" }), /Start one with \/alexein sign-in\./);
    const said = await run("sign-in");
    assert.deepEqual(t.helpers, []);
    assert.match(said, /^To sign in OpenClaw to Alexein, open this address/);
    assert.match(said, /`\/alexein code <the code>`/);
    assert.match(said, /client=openclaw/);
    const done = await run("sign-in-code", { code: await cardCode(said) }, real);
    assert.match(done, /^Signed in to Alexein as ana@example\.test \(Acme\)\. .* \/alexein status shows it\.\n$/);
    for (const out of [said, done, await run("pause"), await run("status")]) assert.doesNotMatch(out, /node /);
  });

  it("gives OpenCode its own commands, and the code's command on its folder", async () => {
    await stand();
    const run = (action, payload = {}) =>
      t.main(["run", "opencode", action, t.data], payload, { env: { ...t.env, SSH_CONNECTION: "1 2 3 4" } });
    assert.match(await run("status"), /Automatic recall: off: \/alexein-sign-in turns it on/);
    assert.match(await run("pause"), /\/alexein-resume turns it back on/);
    const said = await run("sign-in");
    assert.ok(said.includes(`\`echo <the code> | node "${SCRIPT}" run opencode sign-in-code "${t.data}"\``));
  });

  it("finds the console beside the API", () => {
    const url = (env) => hooks.consoleUrl(new hooks.Config({ env }));
    assert.equal(url({}), "https://memory.alexein.ai");
    assert.equal(url({ CLAUDE_PLUGIN_OPTION_API_URL: "http://localhost:8210" }), "http://localhost:3003");
    assert.equal(url({ ALEXEIN_CONSOLE_URL: "http://console.example" }), ""); // plain http only to this computer
    // A self-hosted API: its console is not known, and never guessed as the hosted one.
    const elsewhere = { CLAUDE_PLUGIN_OPTION_API_URL: "https://memory.acme.example" };
    assert.equal(url(elsewhere), "");
    assert.equal(url({ ...elsewhere, ALEXEIN_CONSOLE_URL: "https://app.acme.example" }), "https://app.acme.example");
  });

  it("never signs a self-hosted API in to the hosted one", async () => {
    const env = { ...t.env, CLAUDE_PLUGIN_OPTION_API_URL: "https://memory.acme.example" };
    delete env.ALEXEIN_CONSOLE_URL;
    const out = await t.runHook("session-start", { session_id: "s1", source: "startup" }, { env });
    assert.deepEqual(t.helpers, []);
    assert.match(out, /no personal key for https:\/\/memory\.acme\.example/);
    assert.match(out, /ALEXEIN_CONSOLE_URL/);
    // A key minted for the hosted API is not sent in place of the configured one.
    fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: MINTED, api_url: "https://api.alexein.ai" }));
    assert.equal(new hooks.Config({ env }).key, "");
    assert.equal(new hooks.Config({ env: t.env }).key, MINTED);
  });

  it("does not use a kept key for a bare http API", () => {
    fs.mkdirSync(t.data, { recursive: true });
    fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: "tm_x_0123456789abcdef", api_url: "http://api.example" }));
    assert.equal(new hooks.Config({ env: t.env }).key, "");
  });

  it("has the skills run the commands", () => {
    for (const name of ["sign-in", "status", "pause", "resume"]) {
      const folder = path.join(PLUGIN, "skills", name);
      const text = fs.readFileSync(path.join(folder, "SKILL.md"), "utf8");
      assert.ok(text.includes(`node "\${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" ${name} "\${CLAUDE_PLUGIN_DATA}"`), name);
      assert.ok(text.includes(`allowed-tools: Bash(node "\${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" ${name} *)`), name);
      assert.match(text, /disable-model-invocation: true/);
      // Codex fills in no path: its line names the script from the skill's own folder.
      const codex = `node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex ${name}`;
      assert.ok(text.includes(codex), name);
      assert.equal(path.resolve(folder, "../../scripts/alexein_hooks.mjs"), SCRIPT);
    }
  });

  it("says so, and fails, when a command cannot use its folder", async () => {
    // Codex's sandbox keeps its shell out of ~/.alexein: the person is told, not told it worked.
    fs.writeFileSync(path.join(t.tmp, "a-file"), "");
    const data = path.join(t.tmp, "a-file", "data");
    for (const [action, said] of [["pause", /^Alexein could not pause: /], ["status", /^Alexein could not read its state: /]]) {
      const out = [];
      const code = await withEnv(t.env, () => hooks.main(["node", SCRIPT, action, data], { print: (line) => out.push(line) }));
      assert.equal(code, 1);
      assert.match(out.join("\n"), said);
    }
  });
});

describe("what a key is", () => {
  // Every request names the app user `me`. For a personal key that is the person's own memory;
  // for a project's key it would be an app user of that project, where a developer's sessions
  // would be saved and billed (review, 2026-11-26). A key is used only once the API says it is
  // personal.
  const ME_PERSONAL = { kind: "key", org: "acme", project: "_a1b2c3d4e5", writes: true };
  const ME_PROJECT = { kind: "key", org: "acme", project: "production", writes: true };
  beforeEach(() => {
    hooks.io.keyKind = hooks.keyKind;
  });

  it("asks once about a personal key, then uses it", async () => {
    const net = network(respond(200, ME_PERSONAL), respond(200, SEARCH));
    assert.match(await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { net }), /additionalContext/);
    const [me, search] = net.requests;
    assert.deepEqual([me.method, me.url], ["GET", "https://api.example.test/v1/me"]);
    assert.ok(!("x-alexein-user" in me.headers));
    assert.equal(search.headers["x-alexein-user"], "me");
    assert.doesNotMatch(fs.readFileSync(path.join(t.data, "key-kind.json"), "utf8"), /tm_testkey/);
    const next = network(respond(200, SEARCH));
    await t.runHook("prompt", { session_id: "s2", prompt: LEDGER }, { net: next });
    assert.deepEqual(next.requests.map((r) => r.url), ["https://api.example.test/v2/memory/search"]);
  });

  it("never sends a project key with me", async () => {
    t.env.ALEXEIN_CONSOLE_URL = "https://console.example.test"; // its API is not hosted
    t.env.DISPLAY = ":0";
    const net = network(respond(200, ME_PROJECT));
    await t.runHook("session-start", { session_id: "s1", source: "startup" }, { net });
    assert.equal(net.requests.length, 1);
    // `refuse`: nothing is looked up, recorded or sent with it, in any hook.
    for (let n = 0; n < 6; n++) await t.exchange(n);
    await t.runHook("flush", { session_id: "s1" });
    assert.deepEqual(t.outbox(), []);
    const shown = await t.command("status");
    assert.match(shown, /not a personal key/);
    assert.match(shown, /\/alexein:sign-in/);
    assert.doesNotMatch(shown, /tm_testkey/);
    // The sign-in is offered instead, and its key is the one used.
    assert.deepEqual(t.helpers, ["sign-in-helper"]);
    fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: MINTED, api_url: "https://api.example.test" }));
    const cfg = new hooks.Config({ env: t.env });
    assert.deepEqual([cfg.key, cfg.keySource, cfg.online], [MINTED, "sign-in", true]);
  });

  it("uses a project key only for the project a bench names", async () => {
    const env = { ...t.env, ALEXEIN_HOOKS_PROJECT: "acme.staging" };
    assert.equal(await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { env, net: network(respond(200, ME_PROJECT)) }), "");
    env.ALEXEIN_HOOKS_PROJECT = "acme.production";
    const net = network(respond(200, SEARCH));
    assert.match(await t.runHook("prompt", { session_id: "s2", prompt: LEDGER }, { env, net }), /additionalContext/);
    assert.equal(net.requests[0].headers["x-alexein-user"], "me");
  });

  it("checks the other agents' keys too", async () => {
    const env = { ...HOST_ENV, HOME: t.tmp };
    for (const host of ["copilot", "cursor", "antigravity", "codex", "gemini"]) {
      const net = network(respond(200, ME_PROJECT));
      const payload = { session_id: "x", prompt: LEDGER, lastUserInput: LEDGER };
      await t.main(["run", host, "prompt", path.join(t.tmp, host)], payload, { env, net });
      assert.deepEqual(net.requests.map((r) => r.url), ["https://api.example.test/v1/me"], host);
    }
  });

  it("does not use the service's secret either", async () => {
    const net = network(respond(200, { kind: "service", writes: true }));
    await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { net });
    assert.equal(net.requests.length, 1);
  });

  it("leaves a key unanswered unused, and asks again later", async () => {
    const net = network(offline());
    assert.equal(await t.runHook("prompt", { session_id: "s1", prompt: LEDGER }, { net }), "");
    assert.equal(net.requests.length, 1);
    // Within the retry time, not asked again (`refuse`); after it, asked.
    await t.runHook("prompt", { session_id: "s2", prompt: LEDGER });
    const file = path.join(t.data, "key-kind.json");
    const kinds = read(file);
    for (const entry of Object.values(kinds)) entry.unknown_at = "2026-01-01T00:00:00Z";
    fs.writeFileSync(file, JSON.stringify(kinds));
    const again = network(respond(200, ME_PERSONAL), respond(200, SEARCH));
    assert.match(await t.runHook("prompt", { session_id: "s3", prompt: LEDGER }, { net: again }), /additionalContext/);
  });

  it("marks a refused key", async () => {
    await t.runHook("session-start", { session_id: "s1" }, { net: network(respond(401, {})) });
    assert.match(await t.command("status"), /refused \(HTTP 401\)/);
  });

  it("takes no key from ALEXEIN_API_KEY in Claude Code", () => {
    assert.equal(new hooks.Config({ env: { CLAUDE_PLUGIN_DATA: t.data, ALEXEIN_API_KEY: "tm_project_0123456789abcd" } }).key, "");
  });

  it("leaves values out of the names an edit writes", () => {
    const [query] = hooks.editQuery("src/jobs/retry.ts", {
      new_string: "API_TOKEN_9f8e7d6c5b = 1\nconst retryBackoff = 2\nretryBackoff()\n",
    });
    assert.match(query, /retryBackoff/);
    assert.doesNotMatch(query, /9f8e7d6c5b/);
  });
});

describe("while the key is checked", () => {
  // Until the API says what a key is, nothing is looked up or sent with it, the exchanges are
  // kept, and status and the session's note say so (second review, 2026-11-26).
  let answerWith;
  beforeEach(() => {
    answerWith = offline();
    hooks.io.keyKind = async () => {
      if (answerWith instanceof Error) throw answerWith;
      return answerWith;
    };
  });
  const unknownAgain = () => {
    const file = path.join(t.data, "key-kind.json");
    const kinds = read(file);
    for (const entry of Object.values(kinds)) entry.unknown_at = "2026-01-01T00:00:00Z";
    fs.writeFileSync(file, JSON.stringify(kinds));
  };

  it("keeps the exchanges and says so, then sends them once the key is personal", async () => {
    const out = await t.runHook("session-start", { session_id: "s1", source: "startup" });
    assert.ok(out.trim().startsWith(hooks.LINES + "\n- Automatic recall is waiting"));
    t.inline = false;
    for (let n = 1; n < 6; n++) await t.exchange(n); // `refuse`: nothing looked up or sent
    await t.runHook("flush", { session_id: "s1" });
    assert.equal(t.spawned, 0);
    const batches = t.outbox();
    assert.equal(batches.length, 1);
    assert.equal(read(batches[0]).unchecked.length, 1);
    let shown = await t.command("status");
    assert.match(shown, /not yet confirmed as a personal key/);
    assert.match(shown, /Automatic recall: waiting for the key to be confirmed/);
    assert.match(shown, /kept on this computer/);
    assert.match(shown, /Exchanges waiting to be sent: 5/);
    // Confirmed personal: the next session start sends them.
    unknownAgain();
    answerWith = "personal";
    t.inline = true;
    const net = network(respond(200, {}));
    assert.equal((await t.runHook("session-start", { session_id: "s2" }, { net })).trim(), hooks.LINES);
    assert.equal(net.requests.length, 1);
    assert.equal(net.requests[0].body.items.length, 10);
    assert.deepEqual(t.outbox(), []);
    shown = await t.command("status");
    assert.match(shown, /Automatic recall: on/);
  });

  it("drops them once the key is known not to be personal", async () => {
    t.inline = false;
    await t.exchange(1);
    await t.runHook("flush", { session_id: "s1" });
    assert.equal(t.outbox().length, 1);
    unknownAgain();
    answerWith = "project:acme.production";
    await t.runHook("session-start", { session_id: "s2" });
    // Signed in since with a personal key: the sender sends nothing recorded with the other.
    fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: MINTED, api_url: "https://api.example.test" }));
    await hooks.send(new hooks.Config({ env: without(t.env, "CLAUDE_PLUGIN_OPTION_API_KEY") }));
    assert.deepEqual(t.outbox(), []);
    assert.equal(t.reached, false);
    assert.match(fs.readFileSync(path.join(t.data, "errors.log"), "utf8"), /not personal; dropped/);
  });
});

describe("sign-in count", () => {
  it("does not reset the three times when asked", async () => {
    const env = { HOME: t.tmp, CLAUDE_PLUGIN_DATA: t.data, CLAUDE_CODE_SESSION_ATTENDED: "1", DISPLAY: ":0" };
    fs.mkdirSync(t.data, { recursive: true });
    const file = path.join(t.data, "sign-in.json");
    fs.writeFileSync(file, JSON.stringify({ opened_at: "2026-01-01T00:00:00Z", auto_tries: hooks.SIGN_IN_TRIES }));
    t.env = env;
    assert.match(await t.command("sign-in"), /browser is opening/);
    const tried = read(file);
    assert.equal(tried.auto_tries, hooks.SIGN_IN_TRIES);
    tried.opened_at = "2026-01-01T00:00:00Z";
    fs.writeFileSync(file, JSON.stringify(tried));
    await t.runHook("session-start", { session_id: "s1", source: "startup" }, { env });
    assert.deepEqual(t.helpers, ["sign-in-helper"]); // the asked one only
  });
});

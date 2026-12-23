// Offer to the team: a session that commits or opens a pull request in a GitHub repository is sent
// back once to offer what it settled with memory_suggest, and each offer is checked on this computer
// before it leaves. The repositories are real ones made here with git; Alexein is a stand-in.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { base, hooks, network, PLUGIN, read, respond, SEARCH } from "./helpers.mjs";

const TOOL = "mcp__plugin_alexein_alexein__memory_suggest";
const OFFER = "Billing amounts are stored as integer cents, never floats.";
const WAITING = "Kept for you to share. 2 waiting to share: https://memory.alexein.ai/memory/sharing";

let t;
let env;
let repo;
beforeEach(() => {
  t = base();
  // git is run by the hooks; the tests' environment is otherwise only what Claude Code would set.
  env = { ...t.env, PATH: process.env.PATH, ALEXEIN_CONSOLE_URL: "https://console.example.test" };
  repo = gitRepo("billing", "git@github.com:acme/billing.git");
});
afterEach(() => t.done());

function gitRepo(name, ...remotes) {
  const dir = path.join(t.tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  remotes.forEach((url, i) => execFileSync("git", ["-C", dir, "remote", "add", i ? `r${i}` : "origin", url]));
  return dir;
}

/** The memory tools ask Alexein's server for its tools, as they do when a session starts. */
async function listTools(names = ["memory_search", "memory_add", "memory_suggest"], given = env, host = hooks.CLAUDE) {
  hooks.io.fetch = network(respond(200, { jsonrpc: "2.0", id: 2, result: { tools: names.map((name) => ({ name })) } }));
  try {
    const [line] = await hooks.relay({ env: given, data: t.data, host }, { jsonrpc: "2.0", id: 2, method: "tools/list" }, {});
    return JSON.parse(line).result.tools.map((tool) => tool.name);
  } finally {
    hooks.io.fetch = t.refuse;
  }
}

/** One turn: a prompt, a command in the shell, and the stop; what the stop printed, parsed. */
async function turn({ sid = "s1", cwd = repo, command = "git commit -m 'Store cents'", failed = false, given = env, stop = {}, said = "let's use cents" } = {}) {
  const b = { session_id: sid, cwd, transcript_path: "" };
  await t.runHook("prompt", { ...b, prompt: said }, { env: given });
  await t.runHook(failed ? "tool-failed" : "tool", { ...b, tool_name: "Bash", tool_input: { command } }, { env: given });
  const out = await t.runHook("stop", { ...b, last_assistant_message: "Done.", ...stop }, { env: given });
  return out.trim() ? JSON.parse(out) : null;
}

/** A memory_suggest call as Claude Code makes it: its PreToolUse, then the call through the memory tools. */
async function suggest(args, { sid = "s1", cwd = repo, net = t.refuse, given = env } = {}) {
  await t.runHook("pre-tool", { session_id: sid, cwd, tool_name: TOOL, tool_input: args }, { env: given });
  hooks.io.fetch = net;
  try {
    const message = { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "memory_suggest", arguments: args } };
    const [line] = await hooks.relay({ env: given, data: t.data, host: hooks.CLAUDE }, message, {});
    return JSON.parse(line).result;
  } finally {
    hooks.io.fetch = t.refuse;
  }
}

const answered = () => respond(200, { jsonrpc: "2.0", id: 7, result: { content: [{ type: "text", text: WAITING }] } });

describe("repositories", () => {
  it("reads owner/name from every form of a GitHub remote, and nothing from another host", () => {
    for (const url of [
      "git@github.com:acme/billing.git",
      "git@github.com:acme/billing",
      "https://github.com/acme/billing",
      "https://github.com/acme/billing.git",
      "https://github.com/acme/billing/",
      "https://ci:x@github.com/acme/billing.git",
      "ssh://git@github.com/acme/billing.git",
      "ssh://git@github.com:22/acme/billing",
      "git://github.com/acme/billing.git",
      "GIT@GitHub.com:acme/billing.git",
    ])
      assert.equal(hooks.githubRepo(url).toLowerCase(), "acme/billing", url);
    for (const url of ["git@gitlab.com:acme/billing.git", "https://bitbucket.org/acme/billing", "https://github.com.evil.test/acme/billing", "https://github.com/acme", "/srv/git/billing.git", ""])
      assert.equal(hooks.githubRepo(url), "", url);
  });

  it("binds the session's folder and those a command went to with cd or git -C; another host or no remote binds nothing", () => {
    const other = gitRepo("site", "https://gitlab.com/acme/site.git");
    const bare = gitRepo("scratch");
    const plain = path.join(t.tmp, "plain");
    fs.mkdirSync(plain);
    assert.deepEqual(hooks.boundRepos([repo]), ["acme/billing"]);
    assert.deepEqual(hooks.boundRepos([other, bare, plain, path.join(t.tmp, "missing")]), []);
    const two = gitRepo("two", "git@github.com:acme/api.git", "https://github.com/someone/api.git");
    assert.deepEqual(hooks.boundRepos([two, repo]), ["acme/api", "acme/billing", "someone/api"]);
    assert.deepEqual(hooks.commandDirs(`cd ${repo} && git status`, plain), [repo]);
    assert.deepEqual(hooks.commandDirs(`git -C "${repo}" commit -m x`, plain), [repo]);
    assert.deepEqual(hooks.commandDirs("cd ../billing; pushd sub", plain), [repo, path.join(plain, "sub")]);
    assert.deepEqual(hooks.commandDirs("cd - && cd $HOME && echo cd", plain), []);
    assert.ok(hooks.commits("git commit -m x") && hooks.commits(`git -C ${repo} commit --amend`));
    assert.ok(hooks.commits("gh pr create --fill") && hooks.commits("gh pr merge 12 --squash"));
    assert.ok(!hooks.commits("git status && git log") && !hooks.commits("gh pr view 12") && !hooks.commits("echo commit"));
  });
});

describe("sent back to offer", () => {
  it("once a session, after a commit in a GitHub repository", async () => {
    await listTools();
    const shown = await turn();
    assert.equal(shown.decision, "block");
    assert.equal(shown.reason, hooks.SUGGEST_REASON.replace("{repos}", "acme/billing"));
    assert.match(shown.reason, /memory_suggest/);
    // The turn is still saved as one exchange, and the stop after the offer saves nothing again.
    assert.equal(t.state("s1").exchanges.length, 1);
    assert.equal(await t.runHook("stop", { session_id: "s1", cwd: repo, stop_hook_active: true }, { env }), "");
    assert.equal(await turn(), null); // a second commit: not again this session
    assert.equal((await turn({ sid: "s2" })).decision, "block"); // a new session may be
  });

  it("after a pull request opened or merged with gh, in a repository a command went to", async () => {
    await listTools();
    const plain = path.join(t.tmp, "plain");
    fs.mkdirSync(plain);
    const shown = await turn({ cwd: plain, command: `cd ${repo} && gh pr create --fill` });
    assert.match(shown.reason, /about acme\/billing that/);
    assert.equal((await turn({ sid: "s2", command: "gh pr merge 3 --squash" })).decision, "block");
  });

  it("not without a commit or pull request in the turn", async () => {
    await listTools();
    assert.equal(await turn({ command: "git status && git diff" }), null);
    // A commit in an earlier turn does not count for this one.
    await t.runHook("tool", { session_id: "s1", cwd: repo, tool_name: "Bash", tool_input: { command: "git commit -m x" } }, { env });
    assert.equal(await turn({ command: "npm test" }), null);
  });

  it("not when the person settled nothing in the session, and once they have, at a later commit", async () => {
    await listTools();
    for (const said of ["fix the typo", "commit this", "push it"])
      assert.equal(await turn({ said }), null, said);
    // Settled in a turn with no commit: it counts at the session's next commit.
    await t.runHook("prompt", { session_id: "s1", cwd: repo, prompt: "we'll use pnpm instead of npm" }, { env });
    assert.equal((await turn({ said: "ok commit" })).decision, "block");
  });

  it("not outside a GitHub repository", async () => {
    await listTools();
    const other = gitRepo("site", "git@gitlab.com:acme/site.git");
    const plain = path.join(t.tmp, "plain");
    fs.mkdirSync(plain);
    assert.equal(await turn({ sid: "a", cwd: other }), null);
    assert.equal(await turn({ sid: "b", cwd: plain }), null);
    assert.equal(await turn({ sid: "c", cwd: gitRepo("scratch") }), null);
  });

  it("not with ALEXEIN_SUGGEST=0, saving off for the tools, signed out, paused, or after a failed commit", async () => {
    await listTools();
    const signedOut = { ...env };
    delete signedOut.CLAUDE_PLUGIN_OPTION_API_KEY;
    const cases = {
      off: { given: { ...env, ALEXEIN_SUGGEST: "0" } },
      readOnly: { given: { ...env, CLAUDE_PLUGIN_OPTION_TOOLS_SAVE: "false" } },
      signedOut: { given: signedOut },
      failed: { failed: true },
    };
    for (const [sid, given] of Object.entries(cases)) assert.equal(await turn({ sid, ...given }), null, sid);
    fs.writeFileSync(path.join(t.data, "paused"), "");
    assert.equal(await turn({ sid: "paused" }), null);
    fs.rmSync(path.join(t.data, "paused"));
    assert.equal((await turn({ sid: "on" })).decision, "block");
  });

  it("not when Alexein's server does not list memory_suggest", async () => {
    assert.equal(await turn({ sid: "never-listed" }), null);
    assert.deepEqual(await listTools(["memory_search", "memory_add"]), ["memory_search", "memory_add"]);
    assert.equal(await turn({ sid: "older" }), null);
  });

  it("not when a hook already sent the turn back", async () => {
    await listTools();
    assert.equal(await turn({ stop: { stop_hook_active: true } }), null);
  });
});

describe("offers checked before they leave", () => {
  it("fill in the session and the repository, and are sent", async () => {
    await listTools();
    const net = network(answered());
    const result = await suggest({ items: [{ text: OFFER, kind: "convention" }] }, { net });
    assert.equal(result.isError, undefined);
    assert.equal(net.requests.length, 1);
    assert.deepEqual(net.requests[0].body.params.arguments, {
      items: [{ text: OFFER, kind: "convention", repo: "acme/billing" }],
      session: "claude-code-s1",
    });
    // A call handed on is used once.
    assert.equal(fs.readdirSync(path.join(t.data, "suggest")).length, 0);
  });

  it("about a repository the session does not work in are refused, and nothing is sent", async () => {
    await listTools();
    const result = await suggest({ items: [{ text: OFFER, kind: "fact", repo: "acme/payroll" }] });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /about acme\/payroll, which this session does not work in \(acme\/billing\)\. Nothing was sent\./);
    const plain = path.join(t.tmp, "plain");
    fs.mkdirSync(plain);
    const nowhere = await suggest({ items: [{ text: OFFER, kind: "fact", repo: "acme/billing" }] }, { sid: "s2", cwd: plain });
    assert.match(nowhere.content[0].text, /works in no GitHub repository/);
    assert.equal(t.reached, false);
  });

  it("holding a secret are refused, and nothing is sent", async () => {
    await listTools();
    const result = await suggest({
      items: [
        { text: OFFER, kind: "convention" },
        { text: "Deploys use the token ghp_abcdefghijklmnopqrstuvwxyz0123456789 for the registry.", kind: "fact" },
      ],
    });
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, "Item 2 holds what looks like a password, key or token. Nothing was sent.");
    assert.equal(t.reached, false);
  });

  it("restating what memory showed this session are refused, and nothing is sent", async () => {
    await listTools();
    // The first prompt's recall showed a line; an offer saying the same is refused.
    await t.runHook("prompt", { session_id: "s1", cwd: repo, prompt: "which database does the ledger use here?" }, { env, net: network(respond(200, SEARCH)) });
    let result = await suggest({ items: [{ text: "We chose Postgres for the ledger.", kind: "decision" }] });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /restates what memory showed in this session/);
    // So is one restating what a memory tool returned.
    const said = { content: [{ type: "text", text: "- (2026-12-01, said by someone else) Release freeze starts every Thursday at noon." }] };
    await t.runHook("tool", { session_id: "s1", cwd: repo, tool_name: "mcp__plugin_alexein_alexein__memory_search", tool_input: { query: "release" }, tool_response: said }, { env });
    result = await suggest({ items: [{ text: "The release freeze starts every Thursday at noon.", kind: "convention" }] });
    assert.equal(result.isError, true);
    assert.equal(t.reached, false);
    // What the session settled itself goes.
    const net = network(answered());
    assert.equal((await suggest({ items: [{ text: OFFER, kind: "convention" }] }, { net })).isError, undefined);
    assert.equal(net.requests.length, 1);
  });

  it("that no session handed on are refused", async () => {
    await listTools();
    hooks.io.fetch = t.refuse;
    const message = { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "memory_suggest", arguments: { items: [{ text: OFFER, kind: "fact" }] } } };
    const result = JSON.parse((await hooks.relay({ env, data: t.data, host: hooks.CLAUDE }, message, {}))[0]).result;
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /came from none\. Nothing was sent\./);
    assert.equal(t.reached, false);
  });

  it("cannot be made when the memory tools may not save, nor in an agent that binds no repositories", async () => {
    const readOnly = { ...env, CLAUDE_PLUGIN_OPTION_TOOLS_SAVE: "false" };
    assert.deepEqual(await listTools(undefined, readOnly), ["memory_search"]);
    const result = await suggest({ items: [{ text: OFFER, kind: "fact" }] }, { given: readOnly });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Saving is turned off/);
    assert.deepEqual(await listTools(undefined, { ...env, ALEXEIN_API_KEY: env.CLAUDE_PLUGIN_OPTION_API_KEY }, "codex"), ["memory_search", "memory_add"]);
    assert.equal(t.reached, false);
  });
});

describe("offers waiting", () => {
  it("are counted at the stop after an offer, once", async () => {
    await listTools();
    assert.equal((await turn()).decision, "block");
    await suggest({ items: [{ text: OFFER, kind: "convention" }] }, { net: network(answered()) });
    const out = await t.runHook("stop", { session_id: "s1", cwd: repo, stop_hook_active: true }, { env });
    assert.deepEqual(JSON.parse(out), { systemMessage: "Alexein: 2 suggestions to share are waiting: https://memory.alexein.ai/memory/sharing" });
    assert.equal(await t.runHook("stop", { session_id: "s1", cwd: repo }, { env }), "");
  });

  it("are nothing to offer when no teammate reads the repository: no line for the person, and no nudge again", async () => {
    const lone = respond(200, {
      jsonrpc: "2.0",
      id: 7,
      result: {
        content: [{ type: "text", text: "1. Not kept: no teammate reads this repository in Alexein yet.\n2 waiting to share" }],
        structuredContent: { items: [{ status: "alone", message: "No teammate reads this repository in Alexein yet." }], waiting: 2 },
      },
    });
    await listTools();
    assert.equal((await turn()).decision, "block");
    await suggest({ items: [{ text: OFFER, kind: "convention" }] }, { net: network(lone) });
    assert.equal(await t.runHook("stop", { session_id: "s1", cwd: repo, stop_hook_active: true }, { env }), "");
    // Offered unasked in a new session and answered alone: its next commit is not sent back to offer.
    await suggest({ items: [{ text: OFFER, kind: "convention" }] }, { sid: "s2", net: network(lone) });
    assert.equal(await turn({ sid: "s2" }), null);
    assert.equal((await turn({ sid: "s3" })).decision, "block"); // a session that met no alone answer still is
  });

  it("are counted at a session start at most once a day", async () => {
    await listTools();
    const net = network(respond(200, { suggestions: [], waiting: 3, next: null }));
    const out = JSON.parse(await t.runHook("session-start", { session_id: "s1", source: "startup" }, { env, net }));
    assert.equal(out.systemMessage, "Alexein: 3 suggestions to share are waiting: https://console.example.test/memory/sharing");
    assert.equal(out.hookSpecificOutput.additionalContext, hooks.LINES);
    assert.equal(net.requests.length, 1);
    assert.equal(net.requests[0].url, "https://api.example.test/v2/memory/suggestions/list");
    assert.deepEqual(net.requests[0].body, { state: "pending" });
    assert.equal(net.requests[0].headers["x-alexein-user"], "me");
    assert.equal((await t.runHook("session-start", { session_id: "s2", source: "startup" }, { env })).trim(), hooks.LINES);
    fs.writeFileSync(path.join(t.data, "suggest-asked.json"), JSON.stringify({ at: "2026-01-01T00:00:00Z" }));
    const one = network(respond(200, { waiting: 1 }));
    assert.match(JSON.parse(await t.runHook("session-start", { session_id: "s3" }, { env, net: one })).systemMessage, /1 suggestion to share is waiting/);
  });

  it("are not asked for of a server that does not list memory_suggest, or with ALEXEIN_SUGGEST=0", async () => {
    assert.equal((await t.runHook("session-start", { session_id: "s1" }, { env })).trim(), hooks.LINES);
    await listTools();
    assert.equal((await t.runHook("session-start", { session_id: "s2" }, { env: { ...env, ALEXEIN_SUGGEST: "0" } })).trim(), hooks.LINES);
    assert.ok(!fs.existsSync(path.join(t.data, "suggest-asked.json")));
    assert.equal(read(path.join(t.data, "tools.json")).suggest, true);
  });
});

describe("manifest", () => {
  it("hands each memory_suggest call to the memory tools before it is made, and edits only to the edit recall", () => {
    const groups = read(path.join(PLUGIN, "hooks", "hooks.json")).hooks.PreToolUse;
    const runs = (name) => groups.filter((group) => new RegExp(`^(?:${group.matcher})$`).test(name)).length;
    assert.equal(runs(TOOL), 1);
    assert.equal(runs("mcp__alexein__memory_suggest"), 1);
    assert.equal(runs("mcp__plugin_alexein_alexein__memory_search"), 0);
    assert.equal(runs("Edit"), 1);
  });
});

# 11. Each agent's hooks are tested in the form that agent really sends

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

The same script runs in Claude Code, Copilot, Cursor, Codex, Gemini CLI, Antigravity, Grok Build, OpenCode and
OpenClaw. Each one names the session, the data folder and the reply in its own way, and some of this is only in the
agent's source code. A test that sends Claude Code's fields to every agent would pass while the plugin fails in the
others.

## Decision

For each agent the tests send the payload that the agent sends, and check the output in the form that it reads. Where
an agent gives a plugin's folder only as an argument, or gives a hook and a tool server different variables, both are
tested. In Cursor a reply is never sent back for another pass, because Cursor would submit the reason as the person's
own message. In Codex, whose sandbox can keep a command from writing the settings, the person is told that it did not
work.

## Where it applies

### `tests/hooks.test.mjs`

- `assert.deepEqual(server.args, ["${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs", "mcp", "`: The data folder as its argument too: Claude Code also names it in the server's environment, Grok Build only here.
- `const here = process.cwd();`: An agent that does not know ${CLAUDE_PLUGIN_DATA} passes it as it is (Claude Code warns, and goes on).

### `tests/hosts.test.mjs`

- `it("gives the lines at session start", async () => {`: Copilot CLI and VS Code, PascalCase events: Claude Code's fields, top-level output.
- `const hooksSee = new hooks.Config({ env: { COPILOT_PLUGIN_DATA: "/d/c" }, host: "copilot" `: Copilot gives its hooks COPILOT_PLUGIN_DATA and its plugin's MCP servers PLUGIN_DATA.
- `it("always lets the prompt go on", async () => {`: Cursor: conversation_id, a prompt hook that only says go on, the reply in its own hook.
- `it("gives prompt context as Claude Code takes it", async () => {`: Codex: Claude Code's fields and output; apply_patch names its files in the patch.
- `it("is a Codex plugin too: its hooks and memory tools run as codex, in codex's own folder"`: Codex reads the folder through its portable manifest, plugin.json: mcp.json for the memory tools and the hooks it names. Each runs here as Codex runs it (codex-rs agent_plugin_config.rs): a hook's command in a shell given PLUGIN_ROOT and PLUGIN_DATA (and Claude Code's names for them), the server with ${PLUGIN_ROOT} filled in. Both answer as the codex host, in the folder `@alexein/cli connect`'s hooks use, not PLUGIN_DATA.
- `for (const name of ["pause", "resume", "sign-in", "status"])`: Codex reads no disable-model-invocation: a skill's agents/openai.yaml says whether the model may pick it (codex-rs skills/src/model.rs, allows_implicit_invocation; true unless the policy says otherwise).
- `const grok = (extra = {}) => ({`: Grok Build runs Claude Code's hooks/hooks.json, .mcp.json and skills as they are, naming its session in GROK_SESSION_ID: Claude Code's commands, Claude Code's fields (with its own beside them), and context taken only from its before- and after-tool hooks and its stop (Grok Build 1.0.106, against a stand-in model).
- `const env = { HOME: t.tmp, GROK_SESSION_ID: "01a25c26", ALEXEIN_API_KEY: "" };`: Grok fills in ${CLAUDE_PLUGIN_DATA} in a skill's command and the server's arguments, and gives neither a CLAUDE_PLUGIN_DATA of its own.
- `it("prints JSON only", async () => {`: Gemini CLI: JSON only on stdout; AfterAgent carries the prompt and the reply.
- `it("injects steps and searches once per turn", async () => {`: Antigravity: camelCase, its request wrapped in tags, a prompt hook on every invocation, the reply only in its transcript.
- `for (const host of ["opencode", "openclaw"]) {`: Their plugins run the script from in-process hooks: Claude Code's fields in, { additionalContext } out.
- `assert.ok(new hooks.Config({ env: { PLUGIN_DATA: "/d/p" }, host: "codex" }).data.endsWith(`: Codex's plugin hooks are given PLUGIN_DATA, its skills run in a shell that names none: one folder for both.
- `it("waits at the stop for the reply", async () => {`: Copilot writes the reply to its transcript a moment after its Stop hook starts.

### `tests/push.test.mjs`

- `assert.equal(await t.runHost("cursor", "stop", { ...k, status: "completed" }, env), "");`: Cursor would submit the reason as the person's next message, and it would be saved as theirs (review, 2026-11-26): the flag is ignored there. `refuse`: nothing is looked up.
- `const codex = 'node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex ${name}';`: Codex fills in no path: its line names the script from the skill's own folder.
- `fs.writeFileSync(path.join(t.tmp, "a-file"), "");`: Codex's sandbox keeps its shell out of ~/.alexein: the person is told, not told it worked.

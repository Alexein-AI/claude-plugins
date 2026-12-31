# 6. The memory tools run on the same key as the hooks, through a local server

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

When the hooks and the memory tools signed in separately, a person had to sign in twice, and one could work while the
other did not. Agents also give a tool server only a few seconds to start, and mark it as failed when it is late. The
limits differ from agent to agent.

## Decision

The script is also a small local tool server that passes each message to Alexein with the key the hooks use. If there
is no key yet, it waits less than the agent's own limit, then starts anyway with one tool that opens the sign-in, and says
that its tools changed when a key arrives. An answer that is not valid is never passed to the agent. A tool's older name
is still known, because an older service can still use it.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `"memory_how_they_work",`: what an older server calls it
- `mcpWait: options.mcpWait ?? 8,`: Seconds `initialize` waits for a sign-in under way before answering on its own: under the agent's own MCP start-up timeout (Claude Code 30 s; Codex 10 s; Cursor and Copilot document none, so Codex's).
- `const MCP_TIMEOUT = 60;`: --------------------------------------------------------------------------------------------- The memory tools over stdio: each JSON-RPC message the agent writes, passed to Alexein's MCP server (`<api>/v1/mcp`, Streamable HTTP) with the key these hooks use, and its answer written back. The key is read again for every message. Without a usable one, `initialize` starts the sign-in where a session start would and waits for it a while (host.mcpWait, under the agent's own start-up timeout); if it is not done by then, the server still starts: it answers `initialize` itself and lists one tool that opens the sign-in; once the key is there it tells the agent its tools changed, and from then on every message goes to Alexein. So the agent never marks the server failed for a sign-in that is still under way.
- `const told = session.unsigned && method !== "tools/list" ? [LIST_CHANGED] : [];`: Signed in since this server answered on its own: the agent is told its tools changed.
- `logError(cfg, 'mcp ${method}: HTTP ${response.status}, not JSON-RPC');`: Not JSON-RPC (a proxy's error page, say): the agent's reader is never handed it.

### `tests/mcp.test.mjs`

- `assert.equal(hooks.HOSTS[hooks.CLAUDE].mcpWait, 20);`: Claude Code gives a server 30 s
- `for (const id of ["codex", "cursor", "copilot"]) assert.equal(hooks.HOSTS[id].mcpWait, 8);`: Codex 10 s

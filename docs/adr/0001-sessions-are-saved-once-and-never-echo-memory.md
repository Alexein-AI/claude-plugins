# 1. A session is saved once, and never as an echo of what memory already said

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

A reply that only repeats what memory returned would come back later as new evidence for the same fact. Agents also
fire their stop hook more than once for a turn, crash without a session end, and lose the network in the middle of a
send.

## Decision

An exchange answered from memory with no work done is not saved. Each item's id is made from the session and the
exchange's number, so a batch that is sent again is the same items. A batch refused for what it holds is put aside, and
any other failure is tried again later. Of the work itself, only the names of files and the commands are noted, never a
file's contents or a command's output.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `const MEMORY_READS = new Set([`: The memory tools that read: an exchange that used one, or had the first search's results, may only restate what memory already holds, and its reply is not saved back (stop()). Matched at the end of the agent's name for the tool (Claude Code's mcp__plugin_alexein_alexein__memory_search).
- `async function sweep(cfg, current) {`: Sessions that ended without a SessionEnd - a crash, a closed terminal - have their unsent exchanges sent once they have sat a while; session state past its days is removed.
- `state.prompt = command ? null : stripSecrets(said.trim()).slice(0, TURN_CHARS);`: A slash command's reply is not a conversation with the person: its turn is skipped.
- `async function tool(cfg, hook, failed) {`: --------------------------------------------------------------------------------------------- PostToolUse, PostToolUseFailure: what was done, never what it read or wrote
- `if (!user && hook.stop_hook_active) return false;`: Another hook kept Claude going after this turn's exchange was recorded: the same prompt again, from the transcript, would be a second copy of it.
- `user = said = "";`: A question answered from memory, with nothing done: saved back, the answer came back later as new evidence for what memory already held, and the question alone ahead of the fact in the next session's first recall. Neither is saved; anything new said with it is the agent's to keep with memory_add (the session lines).
- `export function addBody(sid, exchanges, cwd, h = HOSTS[CLAUDE]) {`: POST /v2/memory/add's body: the exchanges as one conversation, the person's turns theirs (`author.self`, role user) and the agent's an assistant's. One `session` for the whole agent session, so its batches are read as one conversation; ids made of the session and the exchange's number, so a batch sent again is the same items, not new ones.
- `const both = [work, said].filter(Boolean).join("\n\n");`: The work first: an assistant's turn is read for its opening.
- `export async function send(cfg) {`: Every batch in `outbox/`, oldest first: sent and removed; refused for what it holds (400, 413, 422) moved to `rejected/` and not sent again; anything else - offline, a 5xx, a key refused or over its limit - left for the next try. One sender at a time; it stops at the first failure that is not the batch's own. Returns how many were accepted.

### `tests/hooks.test.mjs`

- `const b = { session_id: "s1", cwd: "/work/billing" };`: The hunt (2026-11-23): "Which package manager do I use?" and its answer, restated from memory, were saved as a new exchange and came back later as evidence.

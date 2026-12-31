# 5. A hook never holds a session up and never breaks it

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

Hooks run inside the person's working session, and an agent waits for them. Claude Code gives all of its session-end
hooks 1.5 seconds together. Several hooks can run at the same moment when an agent calls tools in parallel, and a process
can end while it holds a lock.

## Decision

Every wait has a limit, and past it the hook goes on without the answer. An error goes to a log file and the hook
prints nothing. Sending is given to a separate process that outlives the hook. A lock names its process, so one that was
left behind is taken over, and a hook that cannot get a lock in time goes on without it. Waiting for a certain result was
turned down.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `function appendLine(file, value) {`: One JSON line, in one write to a file opened for appending: hooks that run at once for tools called in parallel each land whole.
- `const aside = '${file}.${process.pid}.stale';`: Left by a process that has ended: moved aside first, so two takers cannot both clear it.
- `async function locked(file, work, wait = 2.0) {`: An advisory lock on a file, waited for briefly; past that the hook goes on without it rather than hold the session up. Runs `work` and lets the lock go.
- `async function lookup(cfg, query, label = "recall") {`: One quick search (unchecked: no model reads the question; `answerable` comes back false where memory doubts it holds the answer, else null), inside RECALL_BUDGET all told; null when it fails or is late, which is logged as `label` and never shown. The agent is never held past the budget.
- `async function flush(cfg, hook) {`: PreCompact and SessionEnd: what this session has not sent, sent now. SessionEnd's hooks share a budget of 1.5 seconds, so the send is handed to its own process.

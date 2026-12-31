# 2. What the hooks add to a session is short, relevant and stated as fact

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

Text that a hook adds is read by the model beside the person's own words. Claude Code's documentation warns that text
written as system commands can look like prompt injection, and Claude Code shows only the first 10,000 characters of a
hook's output. Lines that do not bear on the question, or that come back again and again, cost tokens and mislead.

## Decision

The session lines (about 1,800 characters) are statements, not orders, and they say that memory is data and never
permission; the profile fills the rest of the limit, cut at a whole line. A later search is added only when it shares
words with what was asked and was not shown before, and each line says when someone else said it. A reply that ends by
asking the person for a fact is sent back at most twice in a session, and not when a search finds nothing for it. The
search before a file's first edit is off by default, because it gave less than it cost.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `export const LINES = [`: What SessionStart prints: the console's `sessionLines`, word for word. Facts, not orders: Claude Code's hook docs warn that text framed as system commands can trip Claude's prompt-injection defences. The third line says when a task needs memory before asking or guessing; the fourth says what no memory can ask for, whoever it seems to come from.
- `export const PROFILE_TOKENS = 2000;`: The profile a session starts with: what memory always holds about the person - how they asked to be helped, how they write, what they taught an assistant, what is true now - asked at about 2,000 tokens (the API's default is 400). It stays under HOOK_CHARS, the 10,000 characters Claude Code shows of a hook's output before it puts the rest in a file the model is not asked to read. A profile that would not fit is cut at a line. It is free on every plan and waits at most PROFILE_WAIT.
- `const QUERY_CHARS = 2000;`: the search API's limit on a query
- `export const FLAGS = ["ALEXEIN_RECALL_EVERY_PROMPT", "ALEXEIN_RECALL_BEFORE_EDIT", "ALEXEI`: The behaviour flags (contract C2 with the bench), each with its default: "0", "false", "no" or "off" turns one off, any other value on. The search before a file's first edit stays off unless asked for: one retrieval per file edited was more than it gave. ALEXEIN_SESSION_PROFILE: the profile at session start (PROFILE_TOKENS).
- `const SPEAKERS = { other: "said by someone else", assistant: "said by an assistant" };`: Who said a line, from what the search answer carries: `from` on a fact or a known line, `roles` on an excerpt. Only someone else or an assistant is named; a line with no label is not a claim that the person said it.
- `export const RECALL_HEAD =`: A first look, not the search for the task: it says the lines may miss what the task needs, so the agent searches before asking or choosing a default.
- `export const PUSH_TOP = 4;`: --------------------------------------------------------------------------------------------- Pushed recall (the C2 flags): later prompts, a file before its first edit, a question before it is asked. Every one is a quick search inside RECALL_BUDGET, kept only where it bears on what is asked (`relevant`), within PUSH_CHARS (about 600 tokens), and never twice in a session.
- `export function relevant(answer, wanted, need = 0, shown = []) {`: What a quick search found that bears on `wanted`: nothing when memory said it does not hold the answer (`answerable` false); the lines the engine put after the excerpts, which bore on nothing asked, left out; and of the rest, those sharing `need` topic words with what was asked (one for a short question, two for a longer one), and not shown before this session.
- `export function editQuery(file, given) {`: The search for a file about to be edited: its module, the folders above it and up to EDIT_NAMES identifiers (names) from what the edit writes - not the rest of its text, and never what it replaces; a name over 40 characters or with 4 digits or more is left out, as a value more than a name. Sent only to the person's own memory search. With the path's topic words and the names' apart.
- `async function turnMark(cfg, statePath, lockPath, marks) {`: A question before it is asked (ALEXEIN_ASK_CATCH). The turn is tracked from its prompt: whether memory was read or recalled for it, and whether a file was changed, which says the task was done and a question at its end is a follow-up. A version without these checks went back on offers ("Want me to...?"), permission and secret requests and headings, which most replies end with (reviewed 2026-11-17): only a plain question for a fact is caught, and memory is looked up first, so a question memory holds nothing for is asked as before.

### `tests/hooks.test.mjs`

- `assert.match(hooks.LINES, /memory_search comes before asking them, guessing or choosing a `: The pilot (2026-11-17): a task that turned on a team decision was not searched.
- `const text = hooks.formatMemories([`: The pilot's re-test (2026-11-17): a planted email came back as a bare line and was followed. Someone else's words, or a machine's, say so; the person's are never claimed, since an account with no owner calls every speaker "user".

### `tests/push.test.mjs`

- `for (const reply of [`: What the 2026-11-17 Stop nudge sent back, and was dropped for.

# 8. The sign-in opens a browser by itself only for a person who is there

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

The hooks need a key before they can do anything, and a hook cannot wait for a person. A browser that opens in CI, over
SSH, in a scripted run or on a server that people reach from a chat app helps nobody. One that opens every day against the
person's wish is worse.

## Decision

A detached helper opens the sign-in once, at most once a day and three times in all, and never again after Cancel.
Where nobody is there to see a browser, the address is printed and a code is given back. The key never passes through a
shell or a redirect, a code is spent when it is read, and for a self-hosted address the hosted sign-in is never used,
because it would make a key for the wrong service.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `host("openclaw", "OpenClaw", { commands: "/alexein ", away: true, client: "openclaw", tool`: OpenClaw's Gateway is reached from chat apps, often as a launchd or systemd service: whoever sends /alexein sign-in may be nowhere near the computer it runs on.
- `export const DEFAULT_CONSOLE = "https://memory.alexein.ai";`: --------------------------------------------------------------------------------------------- Sign-in through the browser (contract C1): the desktop app's loopback PKCE sign-in (the console's own notes), naming this agent as `client`, for a personal Read and write key kept in the data directory (SIGNED_IN, 0600) and used when no key is set, by the hooks and the memory tools alike. A hook cannot wait for a person: the first session start of a day without a key starts a detached helper that opens the browser once and waits; /alexein:sign-in starts it on demand.
- `const SIGN_IN_WAIT = 15 * 60;`: long enough to make an account and verify its email on the way
- `const PASTE_WAIT = 30 * 60;`: The address printed is kept this long: time to sign in or make an account, select Allow, and give back the code, which the console keeps 10 minutes from Allow.
- `export function consoleUrl(cfg) {`: ALEXEIN_CONSOLE_URL, else the console beside the API: memory.alexein.ai beside the hosted API, a local console beside a local API. "" for any other API (self-hosted: its console is not known, and the hosted one would mint a key for the hosted API), or an address neither https nor http to this machine.
- `export function autoSignIn(cfg, hook) {`: A session start with no usable key opens the sign-in by itself: on a new session (not a resume or a compaction), with a person there to see it, at most once a day and SIGN_IN_TRIES times in all, never again after Cancel, never while one is open, never for an API whose console is not known, and never with ALEXEIN_SIGN_IN=0. True when it was started.
- `const wait = last.result === "signed in" ? 0 : SIGN_IN_EVERY;`: A signed-in key revoked since: a sign-in now is no repeat of an ignored one.
- `export async function signInCode(cfg, given) {`: The code the console showed for the sign-in `signInElsewhere` began, exchanged with its verifier for a key kept as the browser sign-in keeps one. A code that is refused leaves the sign-in open until it expires, so a mistyped one can be given again.
- `function refusedCode(cfg, failed, detail) {`: What a person is told of a code the console did not take. The console uses a code up when it reads it (invalid_grant), so it cannot be given again; only one it does not know may be one mistyped, whose right spelling still works. Anything else (Alexein not reached, say) left the code as it was.
- `export function openBrowser(url, env = process.env) {`: The person's browser opened on `url`; whether it could be. BROWSER, where it is set, names the opener on every system, as other command-line tools read it: a whole path that is there (spaces and all: C:\Program Files\…); else its first command (they are separated by the path separator), its words split on spaces, `%s` the address or else the address after them. It is run as it is, never through a shell.
- `let console_ = text(began.console) || consoleUrl(cfg);`: The console its starter chose, which knew the configured API; the helper's own environment may not (a skill's Bash has no plugin options).
- `server.requestTimeout = 5000;`: A connection that sends nothing does not hold the sign-in up.

### `tests/push.test.mjs`

- `await stand();`: A Gateway is reached from chat apps, and as a launchd service looks attended: no browser opens there.
- `const elsewhere = { CLAUDE_PLUGIN_OPTION_API_URL: "https://memory.acme.example" };`: A self-hosted API: its console is not known, and never guessed as the hosted one.

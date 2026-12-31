# 4. The hooks use only a key that Alexein has confirmed is personal

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

Every request from the hooks names the app user `me`. With a personal key, that is the person's own memory. With a
project's key it would be an app user of that project, so a developer who has such a key in the environment would save
private sessions into a customer's project without knowing it.

## Decision

A key is asked about once, and nothing is looked up or sent with it until Alexein says that it is personal. While that
cannot be asked, exchanges stay on the computer, and they are dropped if the key turns out not to be personal. A refused
key is not tried again, and a key that the person set by hand is never replaced by a sign-in. Using whatever key is found
was turned down.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `const USER = "me";`: A personal key reaches its member's own memory under this app user name (the console's "X-Alexein-User: me").
- `export class Config {`: In Claude Code, the plugin's options as it exports them to a hook (`CLAUDE_PLUGIN_OPTION_<KEY>`). In any other agent, ALEXEIN_API_KEY, ALEXEIN_CAPTURE and ALEXEIN_API_URL, or else the settings file. A key is used only once the API has said it is a personal key (`checkKey`): every request names the app user `me`, which for a personal key is the person's own memory and for a project's key would be an app user of that project. With no usable key, the key a browser sign-in kept (`signedIn`), on the API it was minted for, unless another API is configured. And the data directory: the agent's plugin data directory where it names one, or a folder of this host's own. The behaviour flags (FLAGS) come from the environment, each with its default (FLAG_DEFAULTS).
- `this.keyKind = this.key ? cachedKind(this.data, this.key) : null;`: "personal", another kind (never used), or null until the API is asked (`checkKey`). A project's key is used only where ALEXEIN_HOOKS_PROJECT names that very project (`<org>.<project>`): a test bench's deliberate choice, never an exported key's accident.
- `if (kept && ["", DEFAULT_API, kept.api_url].includes(this.configuredApi)) {`: A key minted for the hosted API is not sent there in place of a configured one.
- `get signedOut() {`: No key these hooks can use: none set, or only a signed-in one the API has refused. A key set by hand and refused is the person's to replace; it is not signed over.
- `function keyRefused(cfg, status, detail) {`: The API said the key is not one it accepts (revoked, or never issued): it is not tried again, and nothing is recorded to send with it, until the key is replaced; status says so.
- `isFirst = !state.searched && !command && cfg.online;`: With the key still being checked, nothing is looked up: the session's first search waits for a prompt after it is confirmed.

### `tests/hooks.test.mjs`

- `await t.runHook("session-start", { session_id: "s1" });`: The hunt (2026-11-23): a revoked key showed as "set", and every session tried it.

### `tests/push.test.mjs`

- `fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: MINTED, api_ur`: A key minted for the hosted API is not sent in place of the configured one.
- `const ME_PERSONAL = { kind: "key", org: "acme", project: "_a1b2c3d4e5", writes: true };`: Every request names the app user `me`. For a personal key that is the person's own memory; for a project's key it would be an app user of that project, where a developer's sessions would be saved and billed (review, 2026-11-26). A key is used only once the API says it is personal.
- `let answerWith;`: Until the API says what a key is, nothing is looked up or sent with it, the exchanges are kept, and status and the session's note say so (second review, 2026-11-26).
- `fs.writeFileSync(path.join(t.data, "signed-in.json"), JSON.stringify({ key: MINTED, api_ur`: Signed in since with a personal key: the sender sends nothing recorded with the other.

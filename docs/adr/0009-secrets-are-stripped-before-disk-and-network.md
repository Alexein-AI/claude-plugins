# 9. Secrets are taken out before anything is kept on disk or sent

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

Prompts, replies and commands can hold passwords, tokens and keys. They are written to files on the person's computer
before they are sent, so a check that is made only by the service would be too late.

## Decision

Simple patterns replace secrets on the computer, and the request also asks Alexein to redact what it knows. The
patterns are a backstop and not a promise to find everything. The pattern for Alexein's own keys asks for the exact
length, so that ordinary names are left alone. A short flag such as `-p` is a password for one program and a port or a
folder for another, so it is read as a password only after the programs that mean it so. A key is sent only over https, or over http to the same computer, and a
redirect is never followed with it.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `export function usableApi(url) {`: https anywhere; plain http only to this machine, so a key never crosses a network bare.
- `const SECRET = "[secret]";`: --------------------------------------------------------------------------------------------- Secrets: stripped before anything is kept on disk or leaves the machine. Simple patterns, as a backstop; the add also asks the API to redact what it knows.
- `[/(?<![A-Za-z0-9_-])(?:tm|ax)_(?=[A-Za-z0-9_-]{0,42}[A-Z0-9])[A-Za-z0-9_-]{43}(?![A-Za-z0-`: Alexein's own keys: the prefix and exactly 43 characters, with a capital or a digit among them, and no key character either side, so names such as ax_row_dendrogram are kept.
- `const PASSWORD_FLAGS = [`: Each program with the short flag that carries its password. The value may be quoted and hold spaces.
- `const ARGUMENTS =`: What may stand between the program and its flag, at most 400 characters, so a long repetitive line is still read quickly.
- `return squash(text(value).replace(/[\p{Cc}\p{Cf}]/gu, "")).slice(0, most).trim();`: Controls and format characters (direction marks, zero-width ones), which could make a name read as another.
- `async function consolePost(url, body, bearer = "") {`: A POST to the console's sign-in routes, without following a redirect, so a 307 or 308 cannot carry the code, the verifier or the key anywhere else.

# 10. The packages for the plugin directories follow rules that their uploads do not check

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

OpenAI and Anthropic review a plugin before they list it, and the two ask for different things. A package can pass
every check at upload and still be refused, as happened to version 1.2.5 of the ChatGPT package on 2026-12-23.
Claude's directory refused version 1.2.2 as one that needs a person's approval, and it refuses an update that adds an
image. OpenAI's portal refuses an update that changes the server, and resets each sign-in setting that the package
leaves out.

## Decision

The ChatGPT package has a folder of its own outside Claude's plugin, with its own manifest, tool settings, images and
skills, and its sign-in block carries every setting that is live. The tests hold it to OpenAI's published reasons for
a refusal, so a mistake is found before the upload. The skills in Claude's plugin say to save each new thing as it
comes, and have no step that turns off approvals. One package for both directories was turned down.

## Where it applies

### `Makefile`

- `chatgpt-zip:`: The ZIP uploaded to OpenAI's plugin submission portal, to update the Alexein AI listing in ChatGPT: chatgpt/'s plugin.json, mcp.json, assets and skills. Its skills say to save almost everything, unasked; the Claude directory plugin's own (plugins/alexein-ai/skills) say to save each new thing as you go, with no setup step that turns off approvals or writes the app's memory: Claude's directory refused v1.2.2 as needing a person's approval. mcp.json is the listed server as the portal has it live: the portal refuses an update that adds, removes or replaces the server, and resets any auth setting it leaves out, so its auth block carries every live setting (the portal's MCP tab lists them). ChatGPT's files live outside plugins/alexein-ai because Claude's directory refuses an update that adds an image, or a text naming one, to the plugin it lists (v1.1.0, 2026-12-21).

### `tests/chatgpt.test.mjs`

- `import assert from "node:assert/strict";`: OpenAI's rules for a package it publishes that its upload lets through (developers.openai.com/plugins/deploy/submission-errors): 1.2.5 passed every check and was then refused as an "Invalid plugin bundle" (2026-12-23).

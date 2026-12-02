---
description: "Resume Alexein for Claude Code after /alexein:pause: sessions are recorded and sent to memory again, and memory is looked up for each session's first message."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" resume *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" resume "${CLAUDE_PLUGIN_DATA}"
```

Then show the person what it printed, as it is, and nothing more.

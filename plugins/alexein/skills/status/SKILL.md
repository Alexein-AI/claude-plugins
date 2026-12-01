---
description: "Show Alexein's state in Claude Code: whether the hooks are signed in or an API key is set, whether automatic recall and saving are on or paused, and how many exchanges wait to be sent."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" status *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" status "${CLAUDE_PLUGIN_DATA}"
```

Then show the person what it printed, as it is, and nothing more.

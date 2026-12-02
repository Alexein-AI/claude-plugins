---
description: "Sign the Alexein plugin in through your browser: its memory tools, and the hooks that look up your memory and save your sessions on their own. No API key to copy."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" sign-in *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" sign-in "${CLAUDE_PLUGIN_DATA}"
```

Then show the person what it printed, as it is, and nothing more.

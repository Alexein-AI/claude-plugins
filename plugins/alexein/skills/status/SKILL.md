---
description: "Show Alexein's state: whether the hooks are signed in or an API key is set, whether automatic recall and saving are on or paused, and how many exchanges wait to be sent."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" status *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" status "${CLAUDE_PLUGIN_DATA}"
```

In Codex, which does not fill in the paths above, run this one instead, with the folder that holds
this SKILL.md in place of `<skill folder>`. It keeps its state in `~/.alexein/hooks/codex`, outside the
workspace: if the sandbox stops it, ask to run it outside the sandbox.

```
node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex status
```

Then show the person what it printed, as it is, and nothing more.

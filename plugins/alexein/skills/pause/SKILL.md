---
description: "Pause Alexein's hooks: nothing from these sessions is recorded or sent to memory, and no memories are added on their own, until they are resumed."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" pause *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" pause "${CLAUDE_PLUGIN_DATA}"
```

In Codex, which does not fill in the paths above, run this one instead, with the folder that holds
this SKILL.md in place of `<skill folder>`. It keeps its state in `~/.alexein/hooks/codex`, outside the
workspace: if the sandbox stops it, ask to run it outside the sandbox.

```
node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex pause
```

Then show the person what it printed, as it is, and nothing more.

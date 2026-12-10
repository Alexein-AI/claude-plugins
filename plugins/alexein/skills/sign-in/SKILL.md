---
description: "Sign the Alexein plugin in through your browser: its memory tools, and the hooks that look up your memory and save your sessions on their own. No API key to copy."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" sign-in *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" sign-in "${CLAUDE_PLUGIN_DATA}"
```

In Codex, which does not fill in the paths above, run this one instead, with the folder that holds
this SKILL.md in place of `<skill folder>`. It keeps its state in `~/.alexein/hooks/codex`, outside the
workspace: if the sandbox stops it, ask to run it outside the sandbox.

```
node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex sign-in
```

Then show the person what it printed, as it is, and nothing more.

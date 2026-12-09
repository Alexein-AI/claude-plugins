---
description: "Resume Alexein's hooks after a pause: sessions are recorded and sent to memory again, and memory is looked up as each session goes on."
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" resume *)
---

Run this command with the Bash tool, exactly as written:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/alexein_hooks.mjs" resume "${CLAUDE_PLUGIN_DATA}"
```

In Codex, which does not fill in the paths above, run this one instead, with the folder that holds
this SKILL.md in place of `<skill folder>`. It keeps its state in `~/.alexein/hooks/codex`, outside the
workspace: if the sandbox stops it, ask to run it outside the sandbox.

```
node "<skill folder>/../../scripts/alexein_hooks.mjs" run codex resume
```

Then show the person what it printed, as it is, and nothing more.

.PHONY: test check sync chatgpt-zip

# The hooks' tests: Node.js alone, no network beyond stand-ins on 127.0.0.1.
test:
	node --test tests/*.test.mjs

# The tests, and Claude Code's own check of the plugin and the marketplace.
check: test
	cmp $(SKILL) chatgpt/skills/memory/SKILL.md
	claude plugin validate ./plugins/alexein
	claude plugin validate ./plugins/alexein-ai
	claude plugin validate .

# The other agents' plugins, and @alexein/cli, carry a copy of the hooks script: copy it into those
# checkouts when they sit beside this one (copilot-plugin, cursor-plugin, antigravity-plugin, opencode-plugin,
# openclaw-plugin, sdk). OpenCode's and OpenClaw's plugins also carry the memory skill, named as Codex's is.
# @alexein/cli also carries the memory skill, which `connect` gives Codex.
SCRIPT := plugins/alexein/scripts/alexein_hooks.mjs
SKILL := plugins/alexein/skills/memory/SKILL.md
sync:
	@cp $(SKILL) chatgpt/skills/memory/SKILL.md
	@for repo in copilot-plugin cursor-plugin antigravity-plugin opencode-plugin openclaw-plugin; do \
	  if [ -d ../$$repo ]; then mkdir -p ../$$repo/scripts && cp $(SCRIPT) ../$$repo/scripts/ && echo "copied to ../$$repo"; fi; \
	done
	@for repo in opencode-plugin openclaw-plugin copilot-plugin cursor-plugin antigravity-plugin; do \
	  if [ -d ../$$repo ]; then mkdir -p ../$$repo/skills/alexein-memory && sed 's/^name: memory$$/name: alexein-memory/' $(SKILL) > ../$$repo/skills/alexein-memory/SKILL.md && echo "skill copied to ../$$repo"; fi; \
	done
	@if [ -d ../sdk/integrations/cli-js ]; then mkdir -p ../sdk/integrations/cli-js/hooks && cp $(SCRIPT) ../sdk/integrations/cli-js/hooks/ && sed '/^name: memory$$/d' $(SKILL) > ../sdk/integrations/cli-js/hooks/memory-skill.md && sed '/^name: memory$$/d' $(SKILL) > ../sdk/integrations/cli-python/src/alexein_cli/memory-skill.md && echo "copied to ../sdk/integrations/cli-js/hooks"; fi

# The ZIP uploaded to OpenAI's plugin submission portal, to update the Alexein AI listing in ChatGPT: chatgpt/'s
# plugin.json, mcp.json, assets and skills. Its skills say to save almost everything, unasked; the Claude
# directory plugin's own (plugins/alexein-ai/skills) say to save each new thing as you go, with no setup step that
# turns off approvals or writes the app's memory: Claude's directory refused v1.2.2 as needing a person's approval. mcp.json is the listed server as the portal has
# it live: the portal refuses an update that adds, removes or replaces the server, and resets any auth setting it
# leaves out, so its auth block carries every live setting (the portal's MCP tab lists them). ChatGPT's files live
# outside plugins/alexein-ai because Claude's directory refuses an update that adds an image, or a text naming one,
# to the plugin it lists (v1.1.0, 2026-12-21).
chatgpt-zip:
	@mkdir -p dist && rm -f dist/alexein-ai-chatgpt.zip
	cd chatgpt && zip -qrD ../dist/alexein-ai-chatgpt.zip plugin.json mcp.json assets skills
	@unzip -l dist/alexein-ai-chatgpt.zip

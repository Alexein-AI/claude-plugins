.PHONY: test check sync

# The hooks' tests: Node.js alone, no network beyond stand-ins on 127.0.0.1.
test:
	node --test tests/*.test.mjs

# The tests, and Claude Code's own check of the plugin and the marketplace.
check: test
	claude plugin validate ./plugins/alexein
	claude plugin validate .

# The other agents' plugins, and @alexein/cli, carry a copy of the hooks script: copy it into those
# checkouts when they sit beside this one (copilot-plugin, cursor-plugin, antigravity-plugin, sdk).
# @alexein/cli also carries the memory skill, which `connect` gives Codex.
SCRIPT := plugins/alexein/scripts/alexein_hooks.mjs
SKILL := plugins/alexein/skills/memory/SKILL.md
sync:
	@for repo in copilot-plugin cursor-plugin antigravity-plugin; do \
	  if [ -d ../$$repo ]; then mkdir -p ../$$repo/scripts && cp $(SCRIPT) ../$$repo/scripts/ && echo "copied to ../$$repo"; fi; \
	done
	@if [ -d ../sdk/integrations/cli-js ]; then mkdir -p ../sdk/integrations/cli-js/hooks && cp $(SCRIPT) ../sdk/integrations/cli-js/hooks/ && cp $(SKILL) ../sdk/integrations/cli-js/hooks/memory-skill.md && echo "copied to ../sdk/integrations/cli-js/hooks"; fi

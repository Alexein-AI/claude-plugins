.PHONY: test check sync chatgpt-zip

test:
	node --test tests/*.test.mjs

check: test
	cmp $(SKILL) chatgpt/skills/memory/SKILL.md
	claude plugin validate ./plugins/alexein
	claude plugin validate ./plugins/alexein-ai
	claude plugin validate .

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

chatgpt-zip:
	@mkdir -p dist && rm -f dist/alexein-ai-chatgpt.zip
	cd chatgpt && zip -qrD ../dist/alexein-ai-chatgpt.zip plugin.json mcp.json assets skills
	@unzip -l dist/alexein-ai-chatgpt.zip

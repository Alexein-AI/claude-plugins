.PHONY: test check sync copies chatgpt-zip

test:
	node --test tests/*.test.mjs

check: test
	cmp $(SKILL) chatgpt/skills/memory/SKILL.md
	claude plugin validate ./plugins/alexein
	claude plugin validate ./plugins/alexein-ai
	claude plugin validate .

SKILL := plugins/alexein/skills/memory/SKILL.md
sync:
	@cp $(SKILL) chatgpt/skills/memory/SKILL.md
	@node scripts/copies.mjs write

copies:
	@node scripts/copies.mjs check

chatgpt-zip:
	@mkdir -p dist && rm -f dist/alexein-ai-chatgpt.zip
	cd chatgpt && zip -qrD ../dist/alexein-ai-chatgpt.zip plugin.json mcp.json assets skills
	@unzip -l dist/alexein-ai-chatgpt.zip

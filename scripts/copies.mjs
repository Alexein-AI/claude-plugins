import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLISHED = "https://raw.githubusercontent.com/Alexein-AI";
const PLUGINS = ["copilot-plugin", "cursor-plugin", "antigravity-plugin", "opencode-plugin", "openclaw-plugin"];

const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

export function copies() {
  const script = read("plugins/alexein/scripts/alexein_hooks.mjs");
  const skill = read("plugins/alexein/skills/memory/SKILL.md");
  const named = skill.replace(/^name: memory$/m, "name: alexein-memory");
  const unnamed = skill.replace(/^name: memory\n/m, "");
  return [
    ...PLUGINS.flatMap((repo) => [
      { repo, file: "scripts/alexein_hooks.mjs", text: script },
      { repo, file: "skills/alexein-memory/SKILL.md", text: named },
    ]),
    { repo: "sdk", file: "integrations/cli-js/hooks/alexein_hooks.mjs", text: script },
    { repo: "sdk", file: "integrations/cli-js/hooks/memory-skill.md", text: unnamed },
    { repo: "sdk", file: "integrations/cli-python/src/alexein_cli/memory-skill.md", text: unnamed },
  ];
}

export function write(beside) {
  const here = copies().filter(({ repo }) => fs.existsSync(path.join(beside, repo)));
  for (const { repo, file, text } of here) {
    const to = path.join(beside, repo, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  return [...new Set(here.map(({ repo }) => repo))];
}

async function published(repo, file) {
  const answer = await fetch(`${PUBLISHED}/${repo}/main/${file}`, { signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error(`answered ${answer.status}`);
  return answer.text();
}

export async function behind(get = published) {
  const found = await Promise.all(
    copies().map(async ({ repo, file, text }) => {
      try {
        return (await get(repo, file)) === text ? "" : `${repo}: ${file} is not the one here`;
      } catch (failed) {
        return `${repo}: ${file} could not be read: ${failed.message}`;
      }
    }),
  );
  return found.filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "write") {
    for (const repo of write(path.dirname(ROOT))) console.log(`copied to ../${repo}`);
  } else {
    const found = await behind();
    for (const line of found) console.error(line);
    if (found.length) process.exit(1);
    console.log("every published copy is the one here");
  }
}

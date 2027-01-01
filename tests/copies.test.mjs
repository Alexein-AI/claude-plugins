import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { behind, copies, write } from "../scripts/copies.mjs";

let beside;
beforeEach(() => (beside = fs.mkdtempSync(path.join(os.tmpdir(), "alexein-copies-"))));
afterEach(() => fs.rmSync(beside, { recursive: true, force: true }));

const held = async (repo, file) => fs.readFileSync(path.join(beside, repo, file), "utf8");

describe("the copies other plugins carry", () => {
  it("are written beside this checkout and are then up to date", async () => {
    const repos = [...new Set(copies().map(({ repo }) => repo))];
    for (const repo of repos) fs.mkdirSync(path.join(beside, repo));
    assert.deepEqual(write(beside), repos);
    assert.deepEqual(await behind(held), []);
    assert.match(await held("cursor-plugin", "skills/alexein-memory/SKILL.md"), /^---\nname: alexein-memory\n/);
    assert.doesNotMatch(await held("sdk", "integrations/cli-js/hooks/memory-skill.md"), /^name:/m);
  });

  it("are written only where there is a checkout", () => {
    fs.mkdirSync(path.join(beside, "opencode-plugin"));
    assert.deepEqual(write(beside), ["opencode-plugin"]);
    assert.deepEqual(fs.readdirSync(beside), ["opencode-plugin"]);
  });

  it("are named when one is older or cannot be read", async () => {
    const found = await behind(async (repo, file) => {
      const mine = copies().find((copy) => copy.repo === repo && copy.file === file).text;
      if (repo === "sdk") throw new Error("answered 404");
      return repo === "copilot-plugin" ? mine.replace("a", "b") : mine;
    });
    assert.equal(found.length, 5);
    assert.ok(found.includes("copilot-plugin: scripts/alexein_hooks.mjs is not the one here"));
    assert.ok(found.includes("sdk: integrations/cli-js/hooks/memory-skill.md could not be read: answered 404"));
  });
});

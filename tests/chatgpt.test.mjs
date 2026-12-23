// OpenAI's rules for a package it publishes that its upload lets through
// (developers.openai.com/plugins/deploy/submission-errors): 1.2.5 passed every check and was then
// refused as an "Invalid plugin bundle" (2026-12-23).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../chatgpt/", import.meta.url);
const openai = JSON.parse(readFileSync(new URL("plugin.json", root), "utf8")).extensions["com.openai"];

test("the ChatGPT package has exactly five positive and three negative review cases", () => {
  const { positive, negative } = openai.review.test_cases;
  assert.deepEqual([positive.length, negative.length], [5, 3]);
});

test("the ChatGPT package names both icons and its setup skill, and holds them", () => {
  for (const path of [openai.interface.logo, openai.interface.composerIcon, openai.onboardingSkill])
    assert.ok(path && existsSync(new URL(path, root)), String(path));
});

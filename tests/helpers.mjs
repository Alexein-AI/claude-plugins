import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as hooks from "../plugins/alexein/scripts/alexein_hooks.mjs";

export { hooks };
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PLUGIN = path.join(ROOT, "plugins", "alexein");
export const SCRIPT = path.join(PLUGIN, "scripts", "alexein_hooks.mjs");
export const KEY = "tm_testkey_0123456789abcdef";
export const FLAGS_OFF = {
  ALEXEIN_RECALL_EVERY_PROMPT: "0",
  ALEXEIN_RECALL_BEFORE_EDIT: "0",
  ALEXEIN_ASK_CATCH: "0",
  ALEXEIN_SESSION_PROFILE: "0",
};

export const SEARCH = {
  query: "q",
  memories: [
    { type: "known", text: "Prefers tabs over spaces.", ref: "r1" },
    { type: "fact", text: "Works on the Lisbon billing service.", ref: "r2" },
    { type: "excerpt", text: "We chose  Postgres\nfor the ledger.", ref: "r3", date: "2026-10-02T10:00:00Z" },
  ],
  notes: [],
};

export const respond =
  (status, body = {}, headers = { "content-type": "application/json" }) =>
  () =>
    new Response(status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body), { status, headers });

export const offline = () => new TypeError("fetch failed", { cause: new Error("offline") });

export const late =
  (ms, answer) =>
  (init = {}) =>
    new Promise((done, fail) => {
      const timer = setTimeout(() => done(answer()), ms);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        fail(init.signal.reason);
      });
    });

export function network(...answers) {
  const net = async (url, init = {}) => {
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    let body = null;
    if (init.body) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    net.requests.push({ url: String(url), headers, method: init.method ?? "GET", body, init });
    const answer = answers.length ? answers.shift() : respond(200, {});
    if (answer instanceof Error) throw answer;
    return answer(init);
  };
  net.requests = [];
  return net;
}

export async function withEnv(env, work) {
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  try {
    return await work();
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

export const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function base() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alexein-test-"));
  const t = {
    tmp,
    data: path.join(tmp, "data"),
    spawned: 0,
    inline: true,
    helpers: [],
    kinds: [],
    reached: false,
    pending: [],
  };
  t.env = {
    HOME: tmp,
    CLAUDE_PLUGIN_DATA: t.data,
    CLAUDE_PLUGIN_OPTION_API_KEY: KEY,
    CLAUDE_PLUGIN_OPTION_CAPTURE: "true",
    CLAUDE_PLUGIN_OPTION_API_URL: "https://api.example.test",
    ...FLAGS_OFF,
  };
  const saved = { ...hooks.io };
  t.refuse = async () => {
    t.reached = true;
    throw new Error("the network was reached");
  };
  hooks.io.fetch = t.refuse;
  hooks.io.detach = (cfg, argv) => {
    const action = argv[0] === "run" ? argv[2] : argv[0];
    if (action === "send") {
      t.spawned++;
      if (t.inline) t.pending.push(hooks.send(cfg));
    } else {
      t.helpers.push(action);
    }
  };
  hooks.io.keyKind = async (cfg) => {
    t.kinds.push(cfg.key);
    return "personal";
  };
  hooks.io.openBrowser = async () => {
    throw new Error("a browser was opened");
  };

  t.main = async (argv, payload = {}, { env = t.env, net = t.refuse, raw = null } = {}) => {
    hooks.io.fetch = net;
    const out = [];
    t.pending = [];
    const code = await withEnv(env, () =>
      hooks.main(["node", SCRIPT, ...argv], {
        input: async () => raw ?? JSON.stringify(payload),
        print: (line) => out.push(line + "\n"),
      }),
    );
    await Promise.all(t.pending);
    hooks.io.fetch = t.refuse;
    assert.equal(code, 0);
    if (net === t.refuse) assert.equal(t.reached, false, "the network was reached");
    return out.join("");
  };
  t.runHook = (action, payload, options) => t.main([action], payload, options);
  t.command = (action, { net, env } = {}) => t.main([action, t.data], {}, { net, env });
  t.exchange = async (n, { session = "s1", net, reply } = {}) => {
    const b = { session_id: session, cwd: "/work/billing", transcript_path: "" };
    await t.runHook("prompt", { ...b, prompt: `short ${n}` }, { net });
    await t.runHook("stop", { ...b, last_assistant_message: reply ?? `reply ${n}` }, { net });
  };
  t.outbox = () => {
    const folder = path.join(t.data, "outbox");
    if (!fs.existsSync(folder)) return [];
    return fs
      .readdirSync(folder)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => path.join(folder, f));
  };
  t.state = (sid) => read(path.join(t.data, "sessions", `${sid}.json`));
  t.done = () => {
    Object.assign(hooks.io, saved);
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return t;
}

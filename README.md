# Alexein for Claude Code

[![Alexein AI MCP connector](https://glama.ai/mcp/connectors/ai.alexein/memory/badges/score.svg)](https://glama.ai/mcp/connectors/ai.alexein/memory)

Gives Claude Code your [Alexein](https://alexein.ai) memory: it searches what you have told it before answering,
and saves what it learns as you work, so the next session, and your other apps, pick up where this one left off.

## One memory across your AI tools

Alexein is your own memory, not Claude Code's. Connect it to the other AI tools you use too (ChatGPT, Grok Build, GitHub
Copilot, Antigravity and more) and they all share it: a preference you mention in one, a decision you make in
another, or a detail about your project is there in Claude Code the next time it matters, and the other way round.
It also holds what you chose to connect to Alexein, such as Slack, GitHub or email, so answers can come from your
team's conversations and past decisions, not only this chat.

## Install

In Claude Code, send these one at a time, and let each finish:

```
/plugin marketplace add Alexein-AI/claude-plugins
```

```
/plugin install alexein@alexein
```

Claude Code asks where to install it: choose **Install for you (user scope)**. It then asks for the plugin's
options, or says "4 userConfig options not yet set": all four are optional, so leave the API key empty and keep
the others as they are.

One sign-in follows, in your browser, with no key to copy: Alexein's sign-in opens by itself when the next session
starts (or run `/alexein:sign-in`); select **Allow** there. It serves both the memory tools and the hooks that use
memory on their own (see below). Until you allow it, `/mcp` lists alexein with one tool, `alexein_sign_in`, which
opens the sign-in again; once you allow it, the memory tools appear in the same session.

The plugin needs [Node.js](https://nodejs.org) 20 or later on your `PATH`, as `node`.

Coming from 0.2: if you signed the hooks in, there is nothing to do. If you used only `/mcp` › **Authenticate**,
run `/alexein:sign-in` once; the memory tools now use the same sign-in as the hooks.

What is saved is yours to choose, in the plugin's options (`/plugin` › **Installed** › **alexein** › **Configure
options**), before or after you sign in. The sign-in page lists what the plugin does with its key:
- **Save sessions to memory** (on by default): what you ask and Claude Code's final replies, with the names of files
  changed and commands run (below). Off keeps recall, and saves no session.
- **Memory tools may save** (on by default): Claude Code may save facts with `memory_add`. Off keeps the memory tools
  read-only, as the read-only choice of the earlier `/mcp` sign-in did.

To connect without the plugin:

```
claude mcp add --transport http --scope user alexein https://api.alexein.ai/v1/mcp
```

then run `/mcp`, choose **alexein**, and sign in. That gives the memory tools alone, without the hooks below.

### Updates

Claude Code does not update plugins from a marketplace you added yourself unless you turn it on: run `/plugin`,
open **Marketplaces**, choose **alexein** and select **Turn on auto-update**. To update by hand, run
`claude plugin marketplace update alexein`, then `claude plugin update alexein@alexein`, and restart Claude Code.

## Recall and saving sessions

The plugin also adds hooks to Claude Code, so it uses your memory on its own, without waiting for Claude to decide
to. They use the same sign-in as the memory tools:

- **Sign-in.** The first time a session starts without it, your browser opens Alexein's sign-in, where you choose
  **Allow**. Nothing is copied or pasted on this computer. If you leave it, it opens again at most once a day, three times in all;
  after **Cancel** it never opens by itself again. `/alexein:sign-in` opens it whenever you like, and
  `ALEXEIN_SIGN_IN=0` in the environment keeps it from ever opening a browser: `/alexein:sign-in` then prints the
  address to open, as below. A `BROWSER` set in the environment is what opens it. Recall starts with your next
  message. The key it
  makes is a personal key labelled **Claude Code · your computer's name**, listed under **My memory › Personal keys** where
  you can revoke it; it is kept in the plugin's data folder, readable only by you. Sessions started by scripts
  (`claude -p`), in CI or over SSH never open a browser: there `/alexein:sign-in` prints an address to open in a
  browser on any computer, and the page then shows a code to give back with the command it prints, within 10
  minutes of selecting **Allow** and 30 minutes of the address; a key made that way is labelled **Claude Code · signed
  in with a code**. Once signed in, `/alexein:status` names the account.
  With a self-hosted **Alexein API address**, it opens only
  once `ALEXEIN_CONSOLE_URL` names that Alexein's app; otherwise set a personal key from it.
- Until then, at the start of every session the hooks add only a short note on how to use the memory tools, and
  that recall is off. Nothing is read or sent, and the memory tools say how to sign in when Claude calls them.

Signed in, or with an API key:

- **Profile.** Each session starts with what your memory always holds about you: how you asked to be helped,
  how you write, what you taught an assistant, and what is true now, up to about 2,000 tokens. It waits at most
  2 seconds, and it is free on every plan. `ALEXEIN_SESSION_PROFILE=0` turns it off.
- **Recall.** The first message of each session (when it is at least 20 characters) is looked up in your memory,
  and the best matches are added to the session as context. Then, as the session goes on:
  - a later message that turns to a new topic is looked up too;
  - a reply that ends by asking you something memory may hold is sent back once, so Claude looks first.

  Each of these adds only what bears on what was asked, at most about 600 tokens, waits at most 2.5 seconds, and
  counts as one retrieval on your plan. To turn one off, set its environment variable to `0`:
  `ALEXEIN_RECALL_EVERY_PROMPT` or `ALEXEIN_ASK_CATCH`. With `ALEXEIN_RECALL_BEFORE_EDIT=1`, memory is also
  searched before Claude first edits a file in a session: the search names the file and up to six names from the
  edit, such as functions and settings, never the file's contents.
- **Saving sessions.** What you ask and Claude Code's final replies are saved to your memory, together with the
  names of the files it changed and the commands it ran, and whether each one failed. File contents and command
  output are never saved. An exchange answered from your memory, with nothing changed or run, is not saved, so
  what memory already holds does not come back as something new. Exchanges are sent five at a time, and what
  is left is sent when the conversation is compacted or the session ends. Each message saved counts as one event on your plan (two per exchange).
  Anything that looks like a password, key or token is removed before it leaves your computer.
- **Offer to your team.** In a GitHub repository, after Claude Code commits, or opens or merges a pull request,
  the session is sent back once to consider offering what your team should know and could not learn from the
  code or the commit message, at most three sentences, with `memory_offer`. Most work settles nothing worth
  offering, so it is told to offer nothing when unsure, and then it stops and says nothing. Nothing is shared: each
  offer waits in your own memory, seen by you alone, until you choose **Share** under **My memory › Sharing**.
  Before an offer leaves your computer, one about a repository the session did not work in, one holding what
  looks like a password, key or token, and one repeating what memory showed in the session are refused. The
  repository is named by its git remotes on your computer; GitHub is not asked. Once an offer is made, the next stop
  says how many wait, and a session start says so at most once a day. It needs **Memory tools may save** on,
  and a teammate who reads the same repository in Alexein: until then Alexein does not list `memory_offer`, and
  the session is never sent back. `ALEXEIN_SUGGEST=0` turns the offer and the count off.
- If a send fails (for example, you are offline), it is kept on your computer and sent again when your next
  session starts. If the API refuses the key (it was revoked), nothing is looked up or saved with it again until
  you set a new one, and `/alexein:status` says so.

To use a key of your own instead of signing in, make a personal key in the Alexein app under **My memory › Personal keys**
(choose **Read and write** to save sessions). Then run `/plugin` in Claude Code, open **Installed**, choose **alexein**, select
**Configure options**, and paste it into **Alexein API key**. The key is kept in your system's secure credential
store, not in your settings file. The same dialog has **Save sessions to memory**: turn it off to keep recall but
save nothing.

Without the dialog (a script, a remote machine), pass the key when you install, with
`claude plugin install alexein@alexein --config api_key=<your key>`, or set it later by sending
`{"api_key": "<your key>"}` on standard input to `claude plugin configure alexein@alexein --values-stdin`. The
memory tools and the hooks use a key only once Alexein says it is a personal key: a project's key (the one your own
app uses) would save your sessions to an app user of that project, so it is not used, and `/alexein:status` says
so.

A skill, `memory`, tells Claude how to use your memory: when to search before answering, asking or choosing a
default, which tool reads what, and what to save as it goes. Claude loads it whenever a task touches you or your
work; `/alexein:memory` loads it by hand.

Commands:

- `/alexein:pause`: nothing is recorded or sent, and nothing is recalled, until you resume. The memory tools still
  work when Claude uses them.
- `/alexein:resume`: turns recall and saving back on.
- `/alexein:sign-in`: opens the browser sign-in now.
- `/alexein:status`: whether the hooks are signed in or a key is set (and whether the API refused it), whether
  automatic recall and saving are on or paused, and how many exchanges wait to be sent.

The memory tools and the hooks run with Node.js (20 or later) on your `PATH`; without it, Claude Code reports an
error for each. What they keep on your computer is in Claude Code's data folder for the plugin
(`~/.claude/plugins/data/alexein-alexein/`) and is removed when you uninstall the plugin.

## What it can do

The tools are listed at [docs.alexein.ai/mcp/tools](https://docs.alexein.ai/mcp/tools). Everything Claude Code saves can be
seen and erased in the Alexein app, under **My memory**. To disconnect, revoke the
plugin's key (**Claude Code · your computer's name**, or **Claude Code · signed in with a code**) under **My memory › Personal keys** in the app, or uninstall the plugin.

## The same hooks in other agents

`plugins/alexein/scripts/alexein_hooks.mjs` also runs in other coding agents, as
`alexein_hooks.mjs run <host> <action>`; what each agent sends is turned into what Claude Code sends, so the same
code does the work. Their plugins and `@alexein/cli` carry a copy of it and of the memory skill. `make sync` copies both
into checkouts beside this one, and `make copies` says which of the published copies are not the ones here: run it after
a release.

| Agent | Plugin | How Alexein is used | First-message recall | Saving sessions |
|---|---|---|---|---|
| GitHub Copilot (CLI and VS Code) | [copilot-plugin](https://github.com/Alexein-AI/copilot-plugin), `com.github.copilot/hooks/hooks.json` | session start | with the first tool result (its prompt hook can't add context) | reply from its transcript |
| Grok Build (formerly Cursor) | [cursor-plugin](https://github.com/Alexein-AI/cursor-plugin), `hooks/hooks.json` | an always-on rule | with the first tool result | reply from `afterAgentResponse` |
| Antigravity | [antigravity-plugin](https://github.com/Alexein-AI/antigravity-plugin), `hooks.json` | `rules/AGENTS.md` | `PreInvocation` | reply from its transcript; no session end, so the rest goes at a later session start |
| Codex | this repository: `codex plugin marketplace add Alexein-AI/claude-plugins`, then `codex plugin add alexein@alexein`. Codex reads `plugins/alexein/plugin.json`, its `mcp.json` and `hooks/codex.json`; trust the hooks once in `/hooks`. Its skills run the commands in Codex's shell, which its sandbox keeps out of `~/.alexein`: they ask to run outside it. Or `npx @alexein/cli connect` adds the same hooks and the memory tools, on one sign-in | session start | yes | `last_assistant_message` |
| Grok Build terminal | this repository, as Claude Code's plugin: `grok plugin install --trust Alexein-AI/claude-plugins#plugins/alexein`. It runs `hooks/hooks.json`, `.mcp.json` and the skills as they are, and the script tells it from Claude Code by `GROK_SESSION_ID` | the memory tools' own instructions (its session start adds nothing) | with the first tool result (its prompt hook can't add context) | reply from its `Stop` |
| Gemini CLI | none yet (an extension can carry hooks) | session start | yes | `AfterAgent` |
| OpenCode | [opencode-plugin](https://github.com/Alexein-AI/opencode-plugin) (`@alexein/opencode`), its `prompt`, `context` and tool hooks | session start, as system context | yes | the reply from its event stream, at `experimental.idle` |
| OpenClaw | [openclaw-plugin](https://github.com/Alexein-AI/openclaw-plugin) (`@alexein/openclaw`), the memory slot | session start, as system context | `before_prompt_build`, on the owner's own turns only | `before_agent_finalize` |

Outside Claude Code there are no plugin options: the key is `ALEXEIN_API_KEY` (or `api_key` in
`~/.config/alexein/hooks.json`), used only if it is a personal key, with `ALEXEIN_CAPTURE=false` to keep recall only and `ALEXEIN_API_URL` for a
self-hosted API. Without a key, Copilot, Grok Build, Antigravity, Codex, Grok Build terminal, OpenCode and OpenClaw sign in through the browser as Claude Code does
(on demand: `/alexein:sign-in` in Grok Build terminal, `/alexein-sign-in` in OpenCode, `/alexein sign-in` in OpenClaw, and
`run <host> sign-in` elsewhere; OpenClaw's always prints the address, as its Gateway is used from chat apps, and takes
the code with `/alexein code <the code>`). A key made in the browser is labelled **<agent> · your computer's name**, and
one made with a code **<agent> · signed in with a code** (OpenClaw's always). Until then only the note on how to use the memory tools is added. Each agent keeps its state in
its plugin data folder where it has one, or `~/.alexein/hooks/<host>/` (Codex always, so its plugin and what
`@alexein/cli connect` wrote share one sign-in); their own commands, or `run <host> pause | resume | status`
work there as the slash commands do here.

## Development

`make test` runs the tests (Node.js alone; nothing beyond this computer is reached: the sign-in's and the memory
tools' tests run stand-ins on `127.0.0.1`). `make check` also runs `claude plugin validate`.

The recall behaviours under **Recall** and **Profile** are set in the environment: `ALEXEIN_RECALL_EVERY_PROMPT`,
`ALEXEIN_ASK_CATCH` and `ALEXEIN_SESSION_PROFILE` are on unless `0` (`false`, `no` and `off` work too), and `ALEXEIN_RECALL_BEFORE_EDIT` is off
unless `1`. `ALEXEIN_SUGGEST=0` keeps sessions from being sent back to offer what they settled to your team.
The check before asking never runs in Grok Build (`cursor`), which would take the reply as your own message. `ALEXEIN_SIGN_IN=0` keeps any browser from
opening (the sign-in gives its address instead); `ALEXEIN_CONSOLE_URL` points it at another Alexein app (`http://localhost:3003` beside a local API). To try the hooks against a local Alexein, set **Alexein API address** to
`http://localhost:8210`, where a local Alexein's API listens (plain `http` is used only for `localhost`).

## Help

[docs.alexein.ai/mcp](https://docs.alexein.ai/mcp) · zainali@alexein.ai · [Privacy](https://alexein.ai/legal/privacy)

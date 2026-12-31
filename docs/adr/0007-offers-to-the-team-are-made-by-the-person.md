# 7. An offer to the team is checked on the computer and shared only by the person

Status: accepted. Written down on 2026-12-31 from comments in the code.

## Context

A coding session can settle something that a team should know. It also holds things that the team must not see, such as
secrets, and lines from the person's own memory that came from other conversations.

## Decision

An offer waits in the person's own memory until the person shares it, and the tool itself shares nothing. Before an
offer leaves the computer, the script checks that it is about a repository the session works in, holds no secret and does
not repeat a line that memory showed. A session is asked at most once, after a commit or a pull request, and the wording
leans towards offering nothing. When no teammate could read an offer, the session is not asked again.

## Where it applies

### `plugins/alexein/scripts/alexein_hooks.mjs`

- `this.suggest = flag(env.ALEXEIN_SUGGEST, true);`: ALEXEIN_SUGGEST=0: no session is sent back to offer facts to the team, and no count of offers waiting is shown. The tool itself stays (it shares nothing).
- `const SUGGEST = "memory_offer";`: --------------------------------------------------------------------------------------------- Offer to the team (memory_offer). A session in a GitHub repository (its folder, or one a command went to with `cd` or `git -C`) that commits or opens a pull request is sent back once to offer what it settled about that repository. Each offer waits in the person's own memory until they share it in My memory; the tool shares nothing. Before an offer leaves this computer it is checked: about a repository this session works in, holding no secret, and not restating a line memory showed this session, which may come from a conversation the team never saw.
- `const binding = (cfg) => cfg.host.suggest && cfg.online && cfg.toolsSave && !cfg.paused;`: Whether this session's repositories and the lines memory showed it are kept: in an agent whose hooks bind them, with a personal key Alexein accepts, the memory tools allowed to save, and not paused. ALEXEIN_SUGGEST=0 keeps them too: the tool still works when asked.
- `async function suggestWaiting(cfg, sid, answers) {`: How many offers wait, from memory_offer's answer, kept for the session's next stop to say. An offer no teammate would read is nothing to offer: the session is not sent back to offer again, and a call whose every offer was one has no line for the person.
- `async function suggestStop(cfg, hook) {`: At a stop: [the reason to send the session back, a line for the person], each "" for none. Sent back once a session, only after this turn committed or opened a pull request in a GitHub repository, when Alexein's server lists memory_offer, and never when a hook already sent the turn back. The reason leaves the choice to the model, and leans it towards offering nothing. Otherwise, when an offer was made since, how many wait.

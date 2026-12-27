<div align="center">

# Inner Selves

**Each AI character has an inner self. Her telepathic lines and actions appear between the paragraphs of the character's reply — and the reply waits behind a loader until both layers are ready.**

[![version](https://img.shields.io/badge/version-0.1.0-2f3640?style=flat-square)](https://github.com/HakaiGod420/inner-selves/releases)
[![license](https://img.shields.io/badge/license-MIT-2f3640?style=flat-square)](LICENSE)

</div>

---

## What it does

- **Inner selves inside the reply.** After the main model writes the physical reply, a second pass (JSON, `generateRaw` + schema)
  inserts short beats between its paragraphs — actions and telepathic lines from each character's inner self. The original
  reply text is never reworded: the extension only inserts paragraphs, stored as `[[is:Name|action|line]]`.
- **Veiled until ready.** The newest reply stays hidden behind a small loader (two drifting orbs, "Writing the scene" →
  "Inner selves are reacting") until the inner pass is saved and re-rendered. "Show now" lifts the veil early; 45 s timeout,
  Stop, errors and chat switches also lift it. If anything fails, the normal reply appears unchanged.
- **Roster per chat.** Only AI characters have inner selves — `{{user}}` never does and never perceives them. One card
  with several characters, or a group chat, works: each inner self has her own name, voice, traits and colour. **Scan card**
  asks the model to list the card's characters; entries are editable, addable, removable.
- **Director in code.** Per self each turn: `urge` +1 (plus 2 for `flirting`, `rival`, `awkward_silence`, `missed_chance`),
  speak when `urge + random(0..2) >= threshold` (default 3), otherwise act / observe / away. At most 2 speakers and 4
  inserts per reply (configurable). `jealousy`/`frustration` run 0–5 and move at most 1 per turn; `takeover` runs 0–3, off
  by default, and needs a story event for each step.
- **Snapshots on the message.** `message.extra.inner_selves` holds each self's state (location, outfit, activity, mood, urge,
  meters, memories capped at 20, recent topics capped at 5) plus `pending` beats. The current state is the newest snapshot
  *before* the message being processed, so delete / regenerate / swipe roll back naturally.
- **No popups.** Everything lives in the Extensions settings drawer: enabled, veil, inserts per reply, speak threshold,
  takeover toggle, timeout, roster editor, Scan card, Rewrite inner beats, and a replaceable rules box (`rules.md` default).

## Install

*Extensions* → *Install Extension*:

```
https://github.com/HakaiGod420/inner-selves
```

or unzip the release into `SillyTavern/public/scripts/extensions/third-party/Inner-Selves/` and reload.

Requires SillyTavern 1.19+ (tested on 1.20.1). The inner pass uses `generateRaw` on the active Chat Completion connection;
`jsonSchema` is passed when the backend supports it, with a bare-JSON prompt fallback and one retry.

## Layout

```
manifest.json      display_name, loading_order 50, generate_interceptor: innerSelvesInterceptor
index.js           events and wiring only (veil, interceptor, pass, renderer hook, drawer)
settings.html      drawer UI
style.css          beat styling + veil + loader (styles both is-* and custom-is-* class forms)
rules.md           default rules
src/state.js       snapshots, limits, meter/takeover steps, summaries
src/director.js    who speaks / acts / observes this turn (injectable random)
src/prompt.js      inner-pass prompt + JSON schema + Scan card prompt
src/parse.js       defensive JSON reading and text cleanup
src/splice.js      paragraph-aware insertion, strip
src/render.js      [[is:Name|action|line]] → HTML
tests/*.test.js    node --test
```

```bash
node --test tests/     # 24 checks
```

`src/` never touches SillyTavern or the DOM. Manual checks (veil, swipe rollback, group chats, Text Completion, error
paths, mobile) are listed in the spec's test table and still need a pass on a real install.

## License

MIT — see [LICENSE](LICENSE).

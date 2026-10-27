# AGENTS.md: gm-engine (codename)

## What this is
This is an AI game master in the spirit of Friends & Fables (fables.gg), using PF2e Remaster rules from ORC-licensed content. It is built so the AI **cannot** get rules or numbers wrong, and so players always have the final say.

- **Phase 1 (now): player-driven, no AI.**
  - Players do everything through typed commands: build maps, move things, start combat, roll, strike, kill, edit any value, undo.
  - The UI follows the F&F layout. Chat is the main pane, with inline roll cards. The sidebar shows the map and character cards.
- **Phase 2 (later): AI layers, using the same commands.**
  - Jev (TypeSafe) maps text to legal commands and picks monster tactics.
  - A premium director runs a tool loop over the command schemas.
  - Cheap/local NPC voices each get only their own persona, memories and perceived events.

Read `PLAN.md` (v4) before starting. Older `PLAN.v*.md` / `AGENTS.v*.md` files are history only.

## Hard rules
1. **Everything is a command.** Every state change is a `Command` with a Zod schema in `packages/core/src/commands/`.
   - UI buttons, slash commands, the CLI and (later) AI tools all send `CommandEnvelope`s to `execute()`.
   - No UI-only logic. No state writes outside `execute()`.
   - AI tool definitions are generated from these schemas, never hand-written.
2. **Events are the truth; storage is one SQLite file per campaign** (PLAN §5).
   - Tables: `templates` (immutable, versioned; re-import adds a version; instances record `template_version`), `events`, `event_perceivers` (join table), and projections `entities`, `maps`, `encounters`, plus `snapshots`.
   - Each event row records `source` (engine/ai/player), `actor`, `authority`, `command`, `patches`, `inverse_patches`, `caused_by` and `dice`. Perceivers go in `event_perceivers`.
   - The projection is updated **in the same transaction** as the event insert. `fold`/rebuild from the log must equal the live projection (CI test).
   - Events with no patches are normal: `/roll`, chat `message` events, and an attack roll. Damage is a separate event `caused_by` the attack. The chat pane is a view of the log.
   - Rolls are stored as faces and never re-rolled on replay.
3. **Rewind and undo delete.**
   - `rewind {toSeq}` takes a **file-level backup of the campaign SQLite first** (abort if it fails). It then deletes events after `toSeq` and their perceiver rows, later snapshots and memories derived from deleted events, and rebuilds the projection.
   - `undo` = rewind the latest action plus its `caused_by` chain. `inverse_patches` may be used as a fast path, but the result must equal a rebuild.
   - Branching a campaign = copying its SQLite file.
   - No reverse/inverse events are ever appended.
4. **Players have final authority.**
   - `override`, `pin`, `killEntity`, `undo`, `rewind` and `upgradeTemplate` are player-only.
   - After any command, `checkInvariants` runs. It rejects hard violations and emits derived `engine` events for consequences (HP 0 → dying/dead, dead → out of initiative).
5. **Policy, not trust.** `policy(state, source, actor, cmd)` is the single gate.
   - AI narrative writes are allowed.
   - During an encounter, AI mechanical writes are denied with `useEngineAction`.
   - AI writes to player-pinned paths are denied.
   - Write the AI rows and their tests even in Phase 1.
6. **Fields vs notes.**
   - The engine reads only structured `fields`. Notes (`public`, `gm`, `persona`) are text for humans and AI, and the engine never reads them.
   - Fields win on conflict. Notes describe; they don't restate numbers. Keep the notes lint.
7. **`packages/core` is pure.** No I/O, `Math.random`, `Date.now` (except the informational `ts`, stamped by the store, not by core), network or LLM imports. All randomness comes from `WorldState.rng`.
8. **Licensing from day one.**
   - Import only Foundry docs with `publication.license === "ORC"`.
   - Strip Reserved Material (lore HTML, `img`, Paizo proper nouns). The denylist check must pass.
   - Record the Foundry commit in generated files and keep `NOTICE` current.
   - Never put "Pathfinder" in the product name, package names, UI branding or domains.
   - Don't hand-edit generated content; fix the importer.
9. **Nothing from P2EVTT.** Don't copy code from `research/P2EVTT` or any other VTT. Write it fresh.
10. **Memory is derived.**
   - Memories are a rebuildable projection of the log, stored in the campaign file with their source event seqs. When a rewind or undo deletes a source event, the memory is deleted in the same transaction.
   - The engine never reads memories.
   - NPC memory is built only from events with an `event_perceivers` row for that NPC.
11. **No secrets.** Keys come from env. Unit tests never touch the network. Live evals need `EVAL_LIVE=1`.
12. **Ship as one Bun binary** (PLAN §12.1).
   - Use Bun APIs (`bun:sqlite`, `Bun.serve`), not Node-only native modules; anything that breaks `bun build --compile` is out.
   - Never resolve data paths relative to the exe or cwd. Use the user data folder (`%APPDATA%\gm-engine\` on Windows) or `--data-dir`.
   - Bind `127.0.0.1` unless `--lan` is given. Don't bundle models or keys.
13. **Remaster only.** For ambiguous rules, log them in `docs/rules-questions.md`, pick the Player Core / GM Core reading and cite the section.

## Scope guard (Phase 1)
The project is at risk of over-building the VTT before the AI exists. Phase 1 = state + map tree + chat/dice + sidebar + one combat. Don't add these without Bradley's say-so:
- Map images, fog, walls/LOS, drawing tools
- Token art, animation, 3D dice
- Character builder, spells
- Auth, multiple campaigns

If a feature needs more than an existing command plus a minimal view, stop and ask.

## Layout
```
packages/core      pure: state, commands, policy, handlers, invariants, fold, inverse patches, rules/
packages/content   Foundry importer (ORC gate, lore strip, denylist) + generated data
packages/store     one SQLite file per campaign: templates, events, perceivers, projections, snapshots; rewind/undo, pre-rewind backups, branch-by-copy
packages/server    Bun.serve + ws (CommandEnvelope in, events out, resync by seq); src/main.ts is the exe entry
packages/web       M1 debug page: plain HTML + vanilla JS, imported as text and embedded in the exe. React UI is M5.
packages/cli       terminal harness, same commands (REPL still a placeholder; use the debug page)
packages/ai        Phase 2 only: jev/, director/, voice/, memory/, fakes/ (depends on core; never the reverse)
evals/             Phase 2: intent, gate, director, memory cases
.github/workflows  ci.yml: Linux typecheck/test, Windows exe build + smoke test + artifact
```

## Stack
- Bun: runtime, workspaces, `bun test` (+ fast-check). No Vitest unless a package truly needs it (state why in PLAN §12.1).
- TS strict, checked with `bunx tsc --noEmit`. Zod (+ zod-to-json-schema).
- `bun:sqlite`, `Bun.serve` WebSockets, React bundled by Bun. No better-sqlite3, Fastify or Vite.
- Distribution: `bun build --compile --target=bun-windows-x64` → `dist/gm-engine.exe`. Windows x64 first; Linux/macOS later; Tauri maybe later.
- Local models (Ollama) run separately and are never bundled.
- Phase 2:
  - `@typesafe-ai/sdk` against `POST https://api.typesafe.ai/v1/systemone`. Pin a versioned model such as `jev-1.13.0`.
  - A director provider behind `DirectorPort`.
  - An OpenAI-compatible client for NPC voices.
  - SQLite FTS5 for memory search. Vectors only if evals prove they're needed.

## Commands
```
bun install
bun run typecheck         # bunx tsc --noEmit
bun run lint              # ESLint (flat config, typescript-eslint)
bun test                  # unit/property tests, no network
bun run check:licensing   # NOTICE / LICENSE / LICENSE-CONTENT gates
bun run check:denylist    # scan packages/content/data against reserved-denylist.txt
bun run --filter content import -- --foundry ../pf2e-gm/research/foundry-pf2e   # M3
bun run play              # CLI placeholder; send commands from the debug page instead
bun run dev               # server + web with --watch (does not open a browser)
bun run build:win         # bun build --compile --target=bun-windows-x64 → dist/gm-engine.exe
bun run build:linux       # same, bun-linux-x64 → dist/gm-engine
EVAL_LIVE=1 bun run eval  # Phase 2 live evals (costs money, needs keys)
```

## Gotchas
- `process.argv` is `[exe, ...flags]` for a compiled binary and `[bun, script.ts, ...flags]` when running via Bun. Flag parsing must skip the script path only when it is not a flag.
- The user data folder is `%APPDATA%\gm-engine` (Windows), `$XDG_DATA_HOME/gm-engine` or `~/.local/share/gm-engine` (Linux), `~/Library/Application Support/gm-engine` (macOS). Never resolve it relative to the exe or cwd. Tests pass `--data-dir`.
- Bind `127.0.0.1` unless `--lan`. `--port` default is 7777 (fall back to a free port if busy); `--port 0` is a random free port; an explicit busy port fails.
- `packages/web/index.html` and root `NOTICE` are imported `with { type: "text" }` so `bun build --compile` embeds them. Serve `/` by injecting NOTICE into the HTML; do not read those files from disk at runtime. `@types/bun` still types `.html` imports as `HTMLBundle`; coerce with a runtime `typeof === "string"` check.
- `bun:sqlite` includes FTS5 (M0 smoke test). No extra compile flag.
- The Windows CI job also runs the FTS5 test natively, so FTS5 is confirmed on both Linux and Windows Bun.
- `build:win` cross-compiles from Linux (`--sourcemap` also writes a `.map` next to the exe). Windows exe icon/metadata still need the native `windows-latest` CI job.
- `packages/web/index.html` is the M1 debug page (Bradley), served at `/` and `/debug`. It only posts `CommandEnvelope`s; it does not fold state. `{{NOTICE}}` is still injected at serve time. M5 replaces this with the React UI (Bun HTML-bundle import).
- Undo and rewind delete event rows. They are not appended. The HTTP result sets `resync: true`, and the WebSocket sends `{type:"resync"}` so clients reload. Other commands push `{type:"events", events}`. A client can also send `{type:"sync", after:seq}`.
- Snapshots are written every 200 events inside the command transaction (`snapshotEvery` is configurable in tests). `CampaignStore.rebuild()` folds from the latest snapshot at or before the target seq.
- Each campaign is `<data-dir>/campaigns/<id>/campaign.sqlite` (WAL, `foreign_keys=ON`). Pre-rewind and pre-undo backups are `<data-dir>/campaigns/<id>/backups/<ts>-pre-rewind-<seq>.sqlite` via `VACUUM INTO`. A failed backup aborts and leaves the log untouched.
- `packages/core` stamps `ts` as `""`. The store writes the ISO timestamp. Core must not call `Date.now` or `Math.random`. Entity ids are `ent_<cmdId>` and map ids are `map_<cmdId>`.
- Command API shape: `POST /api/campaigns/:id/commands` with `{cmdId, source:"player", actor:{kind:"player",playerId}, visibility:"all", command:{kind:...}}`. `setField`/`pin` paths are relative to the entity, e.g. `fields.hp.current` (not `hp.current`). A player `setField` must be wrapped in `override {inner}`. Stored events expose the command as `command.type` + `command.payload`.
- CI actions must run on Node 24 (Node 20 was removed from runners in Sept 2026): `actions/checkout@v6`, `actions/upload-artifact@v7`, `oven-sh/setup-bun@v2` (already node24), `softprops/action-gh-release@v3`.
- The box has two gh accounts; `anevilman` must be the active one (it has `workflow` scope). Check with `gh auth status` before pushing.
- Test releases: `gh release create <tag> --prerelease --target <FULL 40-char SHA>` (short SHAs are rejected). There is no `zip` binary on the box; use Python `zipfile`.
- Headless check of the debug page on the box: `google-chrome --headless=new --no-sandbox --virtual-time-budget=4000 --dump-dom http://127.0.0.1:<port>/`.
- `grok` (Grok Build CLI) headless: `grok --always-approve --cwd <repo> --prompt-file <file>`; plain output only shows final text, so check `git status` for progress.
- Pushing `.github/workflows/*` from the box needs the `workflow` OAuth scope on the gh token (`gh auth refresh -h github.com -s workflow`, browser/device flow by Bradley). Without it GitHub rejects the push.
- Do not put "Pathfinder" in package names or in `packages/web` / `packages/server` UI strings. Attribution belongs in NOTICE / LICENSE*.

## Testing expectations
- Every command has tests for:
  - schema accept/reject
  - policy for each source
  - its events
  - undo (exact pre-action projection restored; fast path == rebuild)
  - fold/rebuild equality
- Store tests:
  - CI property test: `rebuild() == live projection` for random command sequences
  - rewind deletes events > X, their perceiver rows, later snapshots and derived memories
  - a backup file exists before every rewind, and a failed backup aborts the rewind
  - projection and event insert commit or roll back together
  - re-import adds a template version without changing existing instances
- Rules changes need scripted-dice scenario tests named after the rule (`map-agile-second-attack.test.ts`) and fast-check properties for these invariants:
  - degree bands
  - stacking
  - `legalCommands` ⊆ accepted
  - fold determinism
  - map tree acyclic
- Overrides need invariant re-check tests, e.g. set PC HP 0 → dying 1 + unconscious, and creature HP 0 → dead and removed from initiative.
- AI code (Phase 2) is tested with fakes for routing and policy. Model quality is measured in `evals/`.

## Jev notes (Phase 2)
- Build options only from `legalCommands`.
- No raw numbers in state; turn them into buckets in code.
- Shuffle Choice options with the seeded RNG (first-option bias) and log the order.
- Player text goes into `state` as data, never into `instructions`.
- Docs: https://docs.typesafe.ai (`/llms.txt`). Weak spots: math, counting, indirection, large irrelevant state, adversarial input, option order.

## References
- Foundry PF2e system (`foundryvtt/pf2e`, Apache-2.0 code). Source of creature stats and condition rule elements. Action text is prose; implement each action by hand.
- Archives of Nethys: human cross-check only, not an ingest source.
- F&F memory model (help.fables.gg "Memories", "Working Context Blocks"; patch notes "Memories V2", "Franz 2.0", "25.41 NPC Memory"). It inspires our memory projection; no code involved.
- MemPalace (MIT, Python): evaluated and not a dependency. Its ideas (verbatim text, metadata scoping) are reflected in `packages/ai/memory`.

## Don'ts
- Don't let any model output a number the engine then trusts.
- Don't put rules logic in `ai/`, `server/` or `web/`.
- Don't import OGL/legacy content or Paizo setting lore.
- Don't commit the research clones.
- Don't add a UI control that doesn't map to a command.

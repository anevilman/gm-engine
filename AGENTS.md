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

Read `PLAN.md` (v5.4) before starting; §7 is the rules engine design, §7.13 the activities design and §7.14 the slash-command design. **Status:** M0–M3.2 done; **M3.3 (PLAN §7.14: slash commands from the registry with no aliases; all game systems as activities, steps and hooks; conditions are attributes + hooks; no test content ships) is next**, then M4 (ORC content import). Older `PLAN.v*.md` / `AGENTS.v*.md` files are history only.

## Hard rules
1. **Everything is a command.** Every state change is a `Command` with a Zod schema in `packages/core/src/commands/`.
   - UI buttons, slash commands, the CLI and (later) AI tools all send `CommandEnvelope`s to `execute()`.
   - No UI-only logic. No state writes outside `execute()`.
   - AI tool definitions are generated from these schemas, never hand-written.
2. **Events are the truth; storage is one SQLite file per campaign** (PLAN §5).
   - Tables: `templates` (immutable, versioned; re-import adds a version; instances record `template_version`), `events`, `event_perceivers` (join table), and projections `entities`, `maps`, `encounters`, plus `snapshots`.
   - Each event row records `source` (engine/ai/player), `actor`, `authority`, `command`, `patches`, `inverse_patches`, `caused_by` and `dice`. Perceivers go in `event_perceivers`.
   - The projection is updated **in the same transaction** as the event insert. `fold`/rebuild from the log must equal the live projection (CI test).
   - Events with no patches are normal: `/roll`, chat `message` events, and an attack roll. Each step of an action (attack roll, damage, …) is its own event `caused_by` the action's root event. The chat pane is a view of the log.
   - Rolls are stored as faces and never re-rolled on replay.
3. **Rewind and undo delete.**
   - `rewind {toSeq}` takes a **file-level backup of the campaign SQLite first** (abort if it fails). It then deletes events after `toSeq` and their perceiver rows, later snapshots and memories derived from deleted events, and rebuilds the projection.
   - `undo` = rewind the latest action plus its `caused_by` chain (a paused, half-finished action is removed whole). `inverse_patches` may be used as a fast path, but the result must equal a rebuild.
   - Branching a campaign = copying its SQLite file.
   - No reverse/inverse events are ever appended.
4. **Players have final authority** (PLAN §5.3, §7.2).
   - Any field can be pinned by a player at any time. `pin`, `unpin`, `killEntity`, `undo`, `rewind`, `cancelAction` and `upgradeTemplate` are player-only.
   - `override` can come from a player or the AI, in or out of an encounter (Bradley, 2026-10-27). AI overrides are logged with `source: ai`, flagged in chat, and undoable by players. An AI `override` with `pin: true`, or whose inner command is player-only, is denied.
   - **An override applies its patches and fires nothing**: no steps, no hooks, no consequences. Override HP 0 = HP 0, nobody dies.
   - **Only an override (player or AI) writes a pinned path. The rules engine never does.** Direct writes to a pinned path are rejected (`pinnedByPlayer`). An engine step or hook skips that one write, adds a note to its event ("hp pinned, 8 damage not applied"), and the rest of the action resolves.
   - After every command (override included), hard invariants run. They only reject (schema, refs, map/carry cycles, `hp.current < 0`, `hp.temp < 0`, `fields.actions.left` outside 0..3, encounter `turn.actionsLeft` outside 0..3); they never write.
   - **Consequences are event-driven.** They fire on the step that caused the change (damage to 0 HP → die/knockOut/startDying), never on "state looks like X". Don't add state-scanning fix-ups. Engine writes to a pinned path use the planner's `engineSet` helper: skip that write, note it on the event, continue.
5. **Rules engine shape** (PLAN §7).
   - A game action is an activity (`<kind>.activity.ts`, `defineActivity({kind, cost, traits, requirements, run(a, step)})`). **No generators or `yield`.** `run` is a plain function called with a step counter (first call 0) that returns `{ do: Step[], next }` or `{ do?, done: true }`. Step builders (`spendActions`, `attackRoll`, `rollDamage`, `applyDamage`, `savingThrow`, `addEffect`, `adjustActivity`, …) return `{ kind, params, as? }`. The runner writes each step's output at `a[step.as ?? step.kind]`. There is no `a.check` or `a.damage`. `campaign.pending` is `{ queue: [{activityId, step, depth, id}], paused? }` plus reaction bookkeeping. `startActivity` (`/startActivity <activityKind> <actor> <targets...>`) creates a short-lived `activity` entity on the actor's map. One top-level activity per actor (`actionPending` = that actor is busy); other actors enqueue at the back. A child activity (from a `startActivity` step in a hook offer) goes to the front and the parent waits (`status: waiting`). Resume reads `a.step` and the queue; nothing is replayed. Cancel: `a.cancelled` drops remaining steps and calls `run` once more; `cancelAction` removes the tree without calling `run`. Shield Block is a reaction on `rollDamage` that uses `adjustActivity`. Activity files are purity-linted. **From M3.3 (PLAN §7.14 items 7–8):** `rules/activities/` holds only real activities (`strike`, `power-attack`, `raise-a-shield`). Test activities live in `__fixtures__/activities/` and are injected by tests with `withTestActivities`; never add a `test-*` activity to shipped code (a test enforces this). Commands that need steps (`damage`, `addEffect`, `removeEffect`) run in a command-owned activity (`kind: "command"`, optional `steps(a, step)` in `defineCommand`), not a fake activity kind. Every hook names an exact step kind: there is no `on: "check"`, and an unknown `on` fails the build. **All game systems are activities, steps and hooks (PLAN §7.14 items 9–13).** No rule decisions outside them; engine plumbing (runner, scope, effective, dice, rng, registry) and pure math helpers called by steps are fine. **Conditions are not a thing:** a "condition" is an attribute at `fields.attributes.<slug>` plus hooks in core-rules content on the World; don't add a condition catalog or `ConditionSlug`. Death/dying/KO/leave-initiative are World `after` hooks, not `consequences.ts`. Turns are the `start-turn` / `end-turn` activities, not `turn.ts`. Nothing `test-*` ships: `test-content.ts` and test activities live in `__fixtures__`.
   - Conditions, spell effects, feats, stances and runes are effect instances. Hooks live on effects on any entity or map; collected by the scope walk. There is no global hook registry.
   - Hooks are data of five fixed kinds (modifier, before, after, timing, reaction) that refer to built-in step types. **No code or evaluated expressions in content.**
   - Hooks are tolerant: check preconditions, do nothing if they don't hold, never "fix" overridden state.
   - Effective stats come from one pure function (`effective()`) with PF2e stacking and a "why" breakdown. Never store them.
   - Hook order: fixed by kind, then PF2e rules (fortune/misfortune cancel, IWR order, stacking), else a decision pause.
   - What code can't resolve becomes a `needsDecision` pause answered with step atoms from the allowed vocabulary. They go through the same validation, hooks and pins. The AI never sets numbers directly.
   - **A new step type needs at least two real uses in content.** Otherwise use a decision pause.
6. **Policy, not trust.** `policy(state, source, actor, cmd)` is the single gate.
   - AI narrative writes are allowed.
   - During an encounter, AI mechanical writes are denied with `useEngineAction`.
   - AI direct (non-override) writes to player-pinned paths are denied; an AI `override` writes them (engine steps skip-and-note instead; see rule 4).
   - Write the AI rows and their tests even in Phase 1.
7. **Fields vs notes.**
   - The engine reads only structured `fields`. Notes (`public`, `gm`, `persona`) are text for humans and AI, and the engine never reads them.
   - Fields win on conflict. Notes describe; they don't restate numbers. Keep the notes lint.
8. **`packages/core` is pure.** No I/O, `Math.random`, `Date.now` (except the informational `ts`, stamped by the store, not by core), network or LLM imports. All randomness comes from `WorldState.rng`.
9. **Licensing from day one.**
   - Import only Foundry docs with `publication.license === "ORC"`.
   - Strip Reserved Material (lore HTML, `img`, Paizo proper nouns). The denylist check must pass.
   - Record the Foundry commit in generated files and keep `NOTICE` current.
   - Never put "Pathfinder" in the product name, package names, UI branding or domains.
   - Don't hand-edit generated content; fix the importer.
   - Generated `*.activity.ts` / `*.step.ts` (M4, `content/generated/`) are first-class. **No overrides:** never shadow a generated kind with a hand-written file; any duplicate kind, generated or hand-written, fails the build.
10. **Nothing from P2EVTT.** Don't copy code from `research/P2EVTT` or any other VTT. Write it fresh.
11. **Memory is derived.**
   - Memories are a rebuildable projection of the log, stored in the campaign file with their source event seqs. When a rewind or undo deletes a source event, the memory is deleted in the same transaction.
   - The engine never reads memories.
   - NPC memory is built only from events with an `event_perceivers` row for that NPC.
12. **No secrets.** Keys come from env. Unit tests never touch the network. Live evals need `EVAL_LIVE=1`.
13. **Ship as one Bun binary** (PLAN §12.1).
   - Use Bun APIs (`bun:sqlite`, `Bun.serve`), not Node-only native modules; anything that breaks `bun build --compile` is out.
   - Never resolve data paths relative to the exe or cwd. Use the user data folder (`%APPDATA%\gm-engine\` on Windows) or `--data-dir`.
   - Bind `127.0.0.1` unless `--lan` is given. Don't bundle models or keys.
14. **Remaster only.** For ambiguous rules, log them in `docs/rules-questions.md`, pick the Player Core / GM Core reading and cite the section.
15. **Pre-release: no migrations or back-compat** (Bradley, 2026-11-01). Until a v1 release there are no live campaigns. A schema change just bumps `schema_version`, and older files are unsupported (`unsupportedSchema`). Don't write migrations, read-compat shims or old-campaign tests. From the first release, the never-delete-prod-data, additive-migrations rule applies.

## Scope guard (Phase 1)
The project is at risk of over-building the VTT before the AI exists. Phase 1 = state + map tree + chat/dice + sidebar + one combat. Don't add these without Bradley's say-so:
- Map images, fog, walls/LOS, drawing tools
- Token art, animation, 3D dice
- Character builder, spells (the M3 test spell and Raise a Shield are step-queue fixtures, not a spell system)
- Auth, multiple campaigns

If a feature needs more than an existing command plus a minimal view, stop and ask.

## Layout
```
packages/core      pure: state, commands/*.command.ts, policy, invariants, fold, rules/ (runner, activities/*.activity.ts, scope, steps/*.step.ts, hooks/*.hook.ts, before/*.beforeop.ts, placeholders/*.placeholder.ts), registry.generated.ts
packages/content   Foundry importer (ORC gate, lore strip, denylist) + generated data
packages/store     one SQLite file per campaign: templates, events, perceivers, projections, snapshots; rewind/undo, pre-rewind backups, branch-by-copy
packages/server    Bun.serve + ws (CommandEnvelope in, events out, resync by seq); src/main.ts is the exe entry
packages/web       M3 debug page: plain HTML + vanilla JS, imported as text and embedded in the exe. React UI is M6.
packages/cli       terminal harness, same commands (REPL still a placeholder; use the debug page)
packages/ai        Phase 2 only: jev/, director/, voice/, memory/, fakes/ (depends on core; never the reverse)
evals/             Phase 2: intent, gate, director, memory cases
.github/workflows  ci.yml: Linux typecheck/test, Windows exe build + smoke test + artifact (uploaded unzipped as gm-engine.xex so Chrome allows the download; rename to .exe to run)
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
bun run gen:registry      # rewrite packages/core/src/registry.generated.ts
bun run check:registry    # fail if registry.generated.ts is stale (CI runs this first, Linux and Windows)
bun run typecheck         # gen:registry, then bunx tsc --noEmit
bun run lint              # ESLint (flat config, typescript-eslint)
bun test                  # unit/property tests, no network
bun run check:licensing   # NOTICE / LICENSE / LICENSE-CONTENT gates
bun run check:denylist    # scan packages/content/data against reserved-denylist.txt
bun run --filter content import -- --foundry ../pf2e-gm/research/foundry-pf2e   # M4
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
- `packages/web/index.html` is the M3 debug page (Bradley), served at `/` and `/debug`. It only posts `CommandEnvelope`s (or slash text to `/slash`); it does not fold state. `{{NOTICE}}` is still injected at serve time. M6 replaces this with the React UI (Bun HTML-bundle import).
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
- **Milestones were resequenced in PLAN v5:** M2 Rules core I, M3 Rules core II, M4 ORC content import, M5 One combat, M6 Server + F&F UI, M7 Jev, M8 director, M9 NPC voices + memory, M10 optional vectors. Older notes, prompts and commit messages use v4 numbers (v4 M3 content = v5 M4, v4 M4 combat = v5 M5, v4 M5 UI = v5 M6).
- There is no post-command soft-fix loop. Removing `dead` from a 0-HP creature (override or `removeEffect`) sticks. Consequences live in `rules/consequences.ts` and fire on the event that caused them (`source: "engine"`, `causedBy` the root, `eventCmdId` `${cmdId}:c<n>`).
- Engine writes go through `DraftWriter.engineSet(entityId, relPath, value, note)`. A pinned path is skipped and recorded on the event as `skipped: [{ path, reason: "pinned", note }]`; the rest of the action still resolves. Direct (non-override) writes to a pinned path are rejected `pinnedByPlayer` for every source.
- `entities.carried_by` is a projection of `location.by` (schema_version 2). `campaign.pending` is the shared queue (schema_version 3, shape changed in v5). `maps.effects` is schema_version 4. Schema v5 is a version bump plus legacy-pending cancellation (no new columns). Item and feature effects live in the entity JSON (`fields.effects`). Opening a v1–v4 file never drops rows. A v4 `pending` in the M3 `{rootSeq, actor, queue, stepsRun}` shape is cancelled with the note "legacy pending action cancelled by M3.2 migration". Location remains the source of truth; do not add a carrying list.
- Step events are `causedBy` the activity's root seq. Changes to `pending` are ordinary patches, so fold/rebuild/snapshots/undo cover a paused queue. A paused activity survives closing the store and a server restart.
- One unfinished top-level activity per actor: a second `startActivity` for that actor is `actionPending`. Another actor's activity is accepted and queued at the back. Chat, notes, override, pin/unpin, undo/rewind, resolveDecision, and cancelAction are always allowed. `resolveDecision` with no pause is `noPendingAction`.
- Undo rewinds to just before the root of the latest event's tree (during a pause, the paused activity's `rootSeq`). Chat and overrides made during the pause go with it.
- `fields.actions` is the interim action economy (`{left: 3, reaction: true}` when absent). M5 will move this onto the encounter turn. `spendActions` with too few left rejects the whole command `noActions`.
- Hooks are data on an effect (`kind: modifier|before|after|timing|reaction`); no functions. They are collected by `scopeWalk` / `collectHooks` (`rules/scope.ts`), not a global registry. For involved entity E the order is: E, what E carries (BFS, children by entity id, depth ≤ `MAX_CARRY_DEPTH` 4), other entities on E's map plus what they carry, E's map, then parent maps to World. `reach` defaults to `self`. `carrier` applies to the carrier only, not the item. `map` on a map covers that map and descendant maps. `aura` is the same resolved map; no radius yet. Turn-start/turn-end pushes stay on the actor's own effects. See PLAN §7.12.
- To add a step, command, hook kind, before-op, placeholder, or activity: add `<kind>.step.ts`, `<kind>.command.ts`, `<kind>.hook.ts`, `<op>.beforeop.ts`, `<name>.placeholder.ts`, or `<kind>.activity.ts` anywhere under `packages/core/src` except `__fixtures__`. The folder does not matter. `export default defineStep` / `defineCommand` / `defineHook` / `defineBeforeOp` / `definePlaceholder` / `defineActivity`. Add the kind to the union and the matching const array (`STEP_KINDS`, `COMMAND_KINDS`, `HOOK_KINDS`, `BEFORE_OP_KINDS`, `PLACEHOLDER_NAMES`, `ACTIVITY_KINDS`) when TypeScript requires it, then `bun run gen:registry`. `registry.generated.ts` is committed. `bun test` fails if it is stale. `buildRegistry` throws on a duplicate kind (names both files), a missing handler, or an unknown kind. No overrides: generated and hand-written activity files are equal.
- Loop guards: at most 200 steps per action and depth 16 (`MAX_STEPS_PER_ACTION` / `MAX_STEP_DEPTH`). Exceeding either rejects `depthLimit` and writes nothing.
- Slash (M3.2 as built): `/activity`, `/cast`, `/raise`, `/damage`, `/turnstart`, `/turnend`, `/decide`, `/accept`, `/decline`, `/answer`, `/cancel`, `/check`, `/effect`, `/uneffect`, `/kill`. **M3.3 removes every one of these short forms and the `castSpell` / `raiseShield` command kinds** (PLAN §7.14). From M3.3 the only slash name for a command is `/<commandKind>` (case-insensitive), parsed by that command's `defineCommand({ slash: { usage, parse } })` or the default parser derived from its zod schema; `/<kind> {json}` works for every command. Don't add aliases or separate slash files. Start activities with `/startActivity <activityKind> <actor> <targets...>` and answer decisions with `/resolveDecision <optionId | [step atoms]> [rootSeq=N] [decisionId=X]`. `startTurn`/`endTurn` commands are removed too: use `/startActivity start-turn <actor>` / `end-turn`.
- Rolls consume `WorldState.rng` (PCG32). Every event that rolls patches `["rng"]` to the new state so fold never re-rolls. The store seeds new campaigns; tests call `seedRng`.
- `POST /api/campaigns/:id/slash {text, playerId}` parses with `parseSlash` in core and executes as a player command. `GET /api/campaigns/:id/effective/:entityId` returns `effective()` breakdowns; server/web only call core.
- To add a built-in condition, add a data entry to `packages/core/src/rules/conditions.ts` (`slug`, `valued`, `hooks`). Hooks are copied onto the instance. Don't put functions in the catalog. M3 fixtures live in `rules/test-content.ts` (`test-` prefix). Clumsy/enfeebled wait for M4.
- Pin paths use prefix matching (`pathsConflict` in `policy.ts`): pinning `fields.hp` also covers `fields.hp.current`. `pathsConflict` strips a leading `fields.`.
- Effective stats are not stored anywhere. If a test needs AC, call `effective()`; don't read a cached field.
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
  - stacking (highest bonus / worst penalty per type; untyped penalties stack)
  - `legalCommands` ⊆ accepted
  - fold determinism
  - map tree acyclic
- Authority tests (M2 onward):
  - an override fires no events beyond its own: override creature HP 0 → alive at 0 HP; override PC HP 0 → no dying;
  - removing `dead` from a 0-HP creature by override sticks across later commands;
  - an override that breaks a hard invariant (e.g. `hp.current < 0`) is rejected;
  - a pinned field: an engine step that would write it still resolves, skips that write, and notes it in the event;
  - a direct (non-override) write to a pinned path is rejected with `pinnedByPlayer`.
- Event-driven consequence tests: damage to 0 → creature dead, nonlethal → unconscious, PC → dying 1 (2 on crit) + wounded; `killEntity` → dead + out of initiative.
- Step queue tests (M3 onward):
  - one scenario test per outcome branch, with scripted dice;
  - every step event is `caused_by` the action's root;
  - a paused action persists across reload, and rebuild == live with a pending queue;
  - undo of a half-finished action restores the exact pre-action projection;
  - a second top-level activity for a busy actor is rejected `actionPending`; other actors' activities queue behind;
  - an override during a pause, then resume: the pending step is re-validated or the action cancelled;
  - exceeding the depth/step limit rejects the command and writes nothing.
- Hook tests: a scenario test for every hook interaction found (named after it, e.g. `fortune-misfortune-cancel.test.ts`), tolerant hooks do nothing when an override removed their precondition, and properties: adding then removing an effect restores `effective()` exactly; stacking keeps the highest bonus and worst penalty per type.
- AI code (Phase 2) is tested with fakes for routing and policy. Model quality is measured in `evals/`.

## Jev notes (Phase 2)
- Build options only from `legalCommands`.
- No raw numbers in state; turn them into buckets in code.
- Shuffle Choice options with the seeded RNG (first-option bias) and log the order.
- Player text goes into `state` as data, never into `instructions`.
- Docs: https://docs.typesafe.ai (`/llms.txt`). Weak spots: math, counting, indirection, large irrelevant state, adversarial input, option order.

## References
- Foundry PF2e system (`foundryvtt/pf2e`, Apache-2.0 code). Source of creature stats and condition rule elements (small tagged data objects like `FlatModifier`; the M4 importer maps the kinds our ORC content uses to our modifier/hook kinds and flags the rest). Action text is prose; write each action by hand as an activity (`<kind>.activity.ts`, PLAN §7.13) unless the M4 importer generates it.
- Archives of Nethys: human cross-check only, not an ingest source.
- F&F memory model (help.fables.gg "Memories", "Working Context Blocks"; patch notes "Memories V2", "Franz 2.0", "25.41 NPC Memory"). It inspires our memory projection; no code involved.
- MemPalace (MIT, Python): evaluated and not a dependency. Its ideas (verbatim text, metadata scoping) are reflected in `packages/ai/memory`.

## Don'ts
- Don't let any model output a number the engine then trusts. AI answers decision pauses with options or step atoms within code-set bounds.
- Don't add a state-scanning "fix-up" rule. Consequences belong to the step that caused them.
- Don't put functions or evaluated expressions in effect/hook content.
- Don't put rules logic in `ai/`, `server/` or `web/`.
- Don't import OGL/legacy content or Paizo setting lore.
- Don't commit the research clones.
- Don't add a UI control that doesn't map to a command.

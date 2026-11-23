# AGENTS.md: gm-engine (codename)

An AI game master in the spirit of Friends & Fables on PF2e Remaster ORC rules, built so the AI **cannot** get rules or numbers wrong and players have the final say. Phase 1 (now): player-driven, no AI; Phase 2: AI over the same commands.

**The design lives in `docs/plan/`** (start at `PLAN.md`, the index). Current milestone: **M6** (`docs/plan/milestones.md`; M0–M5 done). Read the plan file for the area you touch before changing it.

## Docs rule
- Plan edits touch only the relevant `docs/plan/*.md` file, written as the current design in present tense.
- Git history is the record: no change notes, version logs, "was/now" text, or manual doc backups (`PLAN.v*.md` etc.).
- An answered question in `docs/plan/questions.md` is folded into the design file and deleted.
- Rules readings go in `docs/rules-questions.md`.

## Hard rules
1. **Everything is a command.** Every state change is a `Command` with a zod schema (`packages/core/src/commands/`) sent as a `CommandEnvelope` to `execute()`. No UI-only logic, no writes outside `execute()`. AI tool defs are generated from the schemas.
2. **Events are the truth; one SQLite file per campaign** (`state.md`). The projection updates in the same transaction as the event insert; rebuild from the log must equal live (CI test). Rolls are stored as faces, never re-rolled.
3. **Rewind and undo delete** events (file backup first; a failed backup aborts). Undo = the latest action's whole `caused_by` tree. Never append inverse events. Branch = copy the file.
4. **Players have final authority.** Pins block engine and hooks (skip-and-note via `engineSet`); only `override` (player or AI) writes a pinned path, and an override fires nothing (no steps, hooks or consequences). Direct writes to a pinned path → `pinnedByPlayer`. Hard invariants only reject. `pin`, `unpin`, `killEntity`, `undo`, `rewind`, `cancelAction`, `upgradeTemplate` are player-only.
5. **All game systems are activities, steps and hooks** (`rules-engine.md`, `activities.md`, `hooks.md`). No rule decisions elsewhere (plumbing and pure math helpers are fine). No generators or `yield`: `run(a, step)` returns `{do, next}` / `{do?, done}`; outputs at `a[step.as ?? step.kind]`. Hooks are data of seven kinds. `modifier`, `before`, `after`, `timing`, and `reaction` name an exact step kind. `iwr` is an immunity, weakness, or resistance entry and does not name a step. `tag` is a participation flag (`no-perception`, `cannot-act`, `no-occupancy`, `out-of-turn-order`, `out-of-encounter`) read by `hasTag` while the hook's `when` matches. It is not stored. No code or evaluated expressions in content; hooks are tolerant. A "condition" is an attribute at `fields.attributes.<slug>` plus hooks in core rules content on the World. Consequences are World `after` hooks. Turns are the `start-turn` / `end-turn` activities. Unresolvable rules become `needsDecision` pauses. A new step type needs two real uses.
6. **Policy, not trust.** `policy()` is the single gate; write the AI rows and tests even in Phase 1.
7. **Fields vs notes.** The engine reads only `fields`; notes are text and never restate numbers (notes lint). Effective stats come from `effective()` and are never stored.
8. **`packages/core` is pure:** no I/O, `Math.random`, `Date.now`, network or LLM imports. Randomness comes from `WorldState.rng`.
9. **Licensing** (`overview.md`): ORC + remaster docs only, Reserved Material stripped, denylist must pass, Foundry commit recorded, `NOTICE` current, no "Pathfinder" in names/UI/domains. Don't hand-edit generated content; fix the importer. No overrides: a duplicate kind fails the build. Copy nothing from P2EVTT or any other VTT.
10. **Memory is derived** from the log and deleted with its source events; the engine never reads it.
11. **No secrets.** Keys from env; unit tests never touch the network; live evals need `EVAL_LIVE=1`.
12. **One Bun binary.** Bun APIs only; data paths from the user data folder or `--data-dir`, never the exe or cwd; bind `127.0.0.1` unless `--lan`.
13. **Remaster only.** Ambiguous rules: log in `docs/rules-questions.md`, use the Player Core / GM Core reading, cite it.
14. **Pre-release: no migrations or back-compat.** Bump `schema_version`; older files → `unsupportedSchema`. From the first release: never delete prod data, migrations additive.
15. **No test content ships.** Test activities/effects live in `packages/core/src/__fixtures__/` (injected with `withTestActivities`); no shipped id starts with `test-`.
16. **Scope guard** (`overview.md`): if a feature needs more than a command plus a minimal view, stop and ask Bradley.
17. **Core does not name content.** Runner, `execute`, hook collection and application, step and before-op infrastructure, `legal` / `legalCommands`, trace, store, server, protocol, and the web model never branch on a specific rule, condition, activity, item, label, trait, or slug. Rule behavior is data: hooks on entities and maps, World-root rules in `rules/core/*.rules.ts`, activities, steps, and their params. Generic ops and generic matchers (traits, attributes, param and field predicates, participation tags) are fine. `rulesText`, labels, and chat lines (`line` on a step, copied to the event as `text`) come from that data. `packages/core/src/rules/no-content-names.test.ts` scans the infrastructure files, including the quick bar, for known condition and content names and fails on a hit. Its allowlist is empty. Activity and step definition files may read their own params. A generic step does not know a particular piece of content.

## Commands
```
bun install
bun run gen:registry      # rewrite packages/core/src/registry.generated.ts (committed)
bun run check:registry    # fail if stale (CI runs it first)
bun run typecheck         # gen:registry, then bunx tsc --noEmit
bun run lint              # ESLint
bun test                  # unit/property tests, no network
bun run check:licensing   # NOTICE / LICENSE / LICENSE-CONTENT gates
bun run check:denylist    # scan packages/content/data
bun run --filter @gm-engine/content import -- --foundry /workspace/gm-engine-logs/pf2e-gm-archive-2026-11-02/research/foundry-pf2e   # M4
bun run dev               # server + web with --watch, no browser
bun run build:win         # → dist/gm-engine.exe   (build:linux → dist/gm-engine)
EVAL_LIVE=1 bun run eval  # Phase 2 live evals (costs money)
```

## Adding a kind
Add `<kind>.step.ts` / `.command.ts` / `.hook.ts` / `.activity.ts`, `<op>.beforeop.ts` or `<name>.placeholder.ts` anywhere under `packages/core/src` except `__fixtures__`, `export default define*`, add the kind to its union and const array (`STEP_KINDS`, `COMMAND_KINDS`, …) when TS requires it, then `bun run gen:registry`. `buildRegistry` throws on a duplicate (names both files), missing handler, unknown kind or case-only command collision. Slash is `/<commandKind>` only (`commands.md`); never add aliases or slash files.

## Gotchas
- `process.argv` is `[exe, ...flags]` compiled and `[bun, script.ts, ...flags]` via Bun; skip the script path only when it is not a flag.
- `--port` defaults to 7777 (free port if busy, with a warning that a Tailscale Serve mapping to that port will miss this process); `--port 0` random; an explicit busy port fails. Tests pass `--data-dir`. The server binds `127.0.0.1` so Tailscale Serve can proxy it; `--lan` binds `0.0.0.0`. Loopback binds accept any `Origin`; `--lan` allows same-origin or `--allowed-origin`.
- The play UI is `packages/web/src` (React, no Vite, no component library). Bun HTML-imports `packages/web/index.html` so `--compile` embeds the bundled JS/CSS; `main.ts` serves that bundle at `/`. `createApp` takes injected HTML strings (`homepageHtml`, `debugHtml`) so handler tests stay offline. The debug page is `packages/web/debug.html` at `/debug` (`with { type: "text" }`); `{{NOTICE}}` is injected there and `GET /api/notice` returns `{ text }`. `@types/bun` types `.html` as `HTMLBundle`; coerce text imports with a runtime `typeof === "string"` check. The UI is a PWA (name `gm-engine`, never "Pathfinder"): `/manifest.webmanifest`, icons at `/icons/`, and `/sw.js` registered only in a secure context. The service worker uses network-first for HTML so new builds show up, caches static assets on fetch, and never intercepts `/api` or the WebSocket. The client uses relative URLs and builds the WebSocket URL from `location` (`wss` when https). Below ~900px the three columns become Chat / Map / Party tabs, with the quick-action bar still at the bottom and map squares at least 40px. A map may have `background: { asset: "/assets/..." }` set by `createMap` or `editMap`; the placeholder cellar image is embedded and served at `/assets/placeholder-battlemap-cellar.jpg`. The ☰ menu items "Load demo: goblin cellar fight" and "Load demo: fighter vs skeleton + goblins" each create a fresh campaign and post the command sequences in `examples/goblin-cellar-fight.slash` and `examples/fighter-vs-skeleton.slash`. Phone access on the tailnet: `tailscale serve --bg --https=10000 http://127.0.0.1:7777` (tailnet only, never funnel).
- Chat is a pure `projectFeed` (snapshot-tested). Quick actions come from `legalCommands` in `packages/core/src/legal.ts`, iterated from the activity registry through the same `prepareActivity` gate as `execute` — do not hard-code per-activity rules there.
- The engine tracer is optional on `execute` / `Session` (`trace` on the run context). Entries are plain JSON. They are never written to the campaign DB or the event log, and does not bump `SCHEMA_VERSION` (currently 10). A missing tracer does no trace work. The chat Debug toggle sends `{ type: "debug", enabled }` on that WebSocket only; it is a connection view preference, not a command and not game state. The server sends `{ type: "trace", commandId, source, ok, entries }` only to connections with debug on, and it builds a trace only when at least one connection on that campaign has debug on.
- `forbid` (`{ op: "forbid", reason }` in `rules/before/forbid.beforeop.ts`) is a `before` op. `prepareActivity`, `beginActivity`, and the `startActivity` step (before it spawns a child) evaluate it on a `startActivity` step and reject with `invariant` plus that reason before any activity entity, `activityStarted` event, action spend, or reaction is written. `when.activityTraits` matches when that step's `params.kind` activity has every listed trait. `when.notActivityKinds` excludes those kinds. Both fields match only `startActivity`. Prone's move limit is the World hook in `rules/core/prone.rules.ts`: move-trait activities are forbidden while `prone` is set, except Stand and Crawl.
- API: `POST /api/campaigns/:id/commands` `{cmdId, source:"player", actor:{kind:"player",playerId}, visibility:"all", command:{kind:...}}`; `POST /api/campaigns/:id/slash {text, playerId}`. `setField`/`pin` paths are entity-relative (`fields.hp.current`); a player `setField` is wrapped in `override {inner}`. Stored events expose `command.type` + `command.payload`.
- Undo/rewind results set `resync: true` and the WebSocket sends `{type:"resync"}`; other commands push `{type:"events", events}`; clients may send `{type:"sync", after:seq}`.
- Core stamps `ts` as `""`; the store writes the ISO time. Ids: `ent_<cmdId>`, `map_<cmdId>`; engine follow-up events use `eventCmdId` `${cmdId}:c<n>`.
- Engine writes go through `DraftWriter.engineSet(entityId, relPath, value, note)`; a pinned path is recorded as `skipped: [{path, reason:"pinned", note}]`. Pin paths prefix-match (`pathsConflict` strips a leading `fields.`).
- Every rolling event patches `["rng"]` (PCG32) so fold never re-rolls; tests call `seedRng`.
- Loop guards: 200 steps per action, depth 16 → `depthLimit`, nothing written.
- CI is `workflow_dispatch` only (no automatic run on push or tags). Actions run on Node 24: `actions/checkout@v6`, `oven-sh/setup-bun@v2`. Linux and Windows jobs run checks only (Linux: check:registry, typecheck, lint, tests, licensing / denylist / import; Windows: check:registry, typecheck, lint, full tests). Builds are local only: `bun run build:win` → `dist/gm-engine.exe`. No CI artifacts or releases.
- Windows setup: install Bun with `winget install Oven-sh.Bun`, then copy `bun.exe` to `bunx.exe` in the same folder (the winget package does not ship `bunx`). A new PowerShell may need the user Path refreshed. Line endings are LF (`* text=auto eol=lf` in `.gitattributes`).
- The box has two gh accounts; `anevilman` must be active (`gh auth status`) and has the `workflow` scope needed to push `.github/workflows/*`.
- Releases: `gh release create <tag> --prerelease --target <full 40-char SHA>`. No `zip` binary on the box; use Python `zipfile`.
- Headless debug page check: `google-chrome --headless=new --no-sandbox --virtual-time-budget=4000 --dump-dom http://127.0.0.1:<port>/`.
- `grok` CLI: `grok --always-approve --cwd <repo> --prompt-file <file>`; watch `git status`.
- Research clones live under `/workspace/gm-engine-logs/pf2e-gm-archive-2026-11-02/research/`; never commit them.
- `bun run check:import` checks the committed goblin and skeleton-guard slices and does not need the Foundry clone. `templates.json` is importer output only. Hand-authored rows (the level-1 fighter, `entityKind: "pc"`) live in `packages/content/data/hand-authored.json` and `shippedTemplates()` appends them. Spawn with `/spawnEntity <templateId> <map> x=<n> y=<n> name=<name> side=<side>`. JSON `/spawnEntity {from,at}` still works. Strike with `/startActivity strike <actor> <target> weapon=<id>` and `nonlethal` for a nonlethal melee Strike. `/heal <target> <formula|N>` is the heal command. `/startEncounter <map> <participants...>` and `/endEncounter` run initiative. Off-turn `startActivity` for a creature in the encounter is `notYourTurn`, including free activities marked `turnBound` (`start-turn`, `end-turn`, `recovery-check`). Reactions and other free or command-owned activities stay legal off-turn. Engine-spawned children skip `prepareActivity`, so a turn-start timing hook can still start `recovery-check` on an unconscious PC. Opening a campaign whose `schema_version` is not `SCHEMA_VERSION` (10) is HTTP 409 `{ ok:false, reason:"unsupportedSchema", found, supported }` on campaign routes, including `/ws` before upgrade; a socket that is already open sends `{ type:"error", reason, found, supported }`. `listCampaignFiles` does not check the schema. Creature immunity, weakness, and resistance are `iwr` hooks on an effect, not creature fields. Every creature HP damage instance is a `resolve-damage` activity started by the World `damage` core rule's `before` hook on `applyDamage`: `applyImmunity`, then `applyWeakness`, then `applyShieldBlock`, then `applyResistance`, then `applyDamage`. `applyShieldBlock` no-ops unless an activity in the parent chain has `fields.shieldBlock`. `reduceDamage` before-hooks run on that `applyDamage`, after resistance. A condition-named immunity changes a damage instance only when the damage type matches.

## Testing expectations
- Every command: schema accept/reject, policy per source, events, undo (fast path == rebuild), fold/rebuild equality.
- Rules: scripted-dice scenario tests named after the rule (`map-agile-second-attack.test.ts`) plus fast-check properties (degree bands, stacking, `legalCommands` ⊆ accepted, fold determinism). Authority, store, activity and hook cases follow the milestone test columns in `docs/plan/milestones.md`.

## Don'ts
- Don't let any model output a number the engine trusts.
- Don't put rules logic in `ai/`, `server/` or `web/`, or import OGL/legacy content or Paizo lore.
- Don't add a UI control that doesn't map to a command. The chat Debug toggle is the exception: it is a per-connection view preference (`{ type: "debug", enabled }`), not a game command.

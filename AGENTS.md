# AGENTS.md: gm-engine (codename)

A GM console on PF2e Remaster ORC rules. The human GM runs the game, combat included, and has the final say. The code owns rules, dice, and numbers. The AI cannot invent them. Phase 1 is the console and random-table generators. Phase 2 is an assistant on local models (no hosted models) that proposes changes the GM accepts, edits, or rejects.

**Design:** `docs/plan/` (index `PLAN.md`). **Current milestone: M13** (history and the calendar). M0–M9, M11, M12, and M12.1 are done. M10 is not started. Read the plan file for the area you touch before changing it. Rules readings go in `docs/rules-questions.md`.

## Docs rule
Plan edits touch only the relevant `docs/plan/*.md` file, written as the current design in present tense. Git history is the record: no change notes, version logs, "was/now" text, or manual doc backups. An answered question in `docs/plan/questions.md` is folded into the design file and deleted.

## Package map
```
packages/core     pure TS: commands, policy, fold, rules, generators. No I/O.
packages/store    one SQLite file per campaign (events + projection)
packages/server   Bun.serve entry (src/main.ts), HTTP, WebSocket
packages/web      React GM console (no Vite). Bun HTML-imports index.html
packages/ai       ModelPort, linking pass, detail pass. Depends on core, never the reverse
packages/content  ORC importer, denylist, generator YAML
packages/cli      bun run play (pointer only; no REPL)
```

| Subsystem | Where |
| --- | --- |
| Commands | `packages/core/src/commands/<kind>.command.ts`. Envelope and slash in `commands/`. `execute()` in `execute.ts`. |
| Policy | `packages/core/src/policy.ts` (`PERMISSIONS`, `policy()`). |
| World types | `packages/core/src/types.ts` (`SCHEMA_VERSION`), defaults in `state.ts`. |
| Event log | `packages/store/src/campaign-store.ts`, SQL in `schema.ts`. Fold in `packages/core/src/fold.ts`. |
| Rules queue | `packages/core/src/rules/runner.ts` (`runQueue`, `beginActivity`). One step: `process-entry.ts`. Helpers: `runner-ops.ts`. |
| Rule modules | `packages/core/src/rules/core/*.rules.ts`. Activities under `rules/activities/`. Steps under `rules/steps/`. |
| Generators | YAML in `packages/content/generators/`. Load and run in `packages/core/src/generators/`. Catalog embedded by `bun run gen:generators`. |
| Linking pass | `packages/ai/src/linking/` (`runLinkingPass`). Server job: `packages/server/src/model-jobs.ts`. |
| Detail pass | `packages/ai/src/detail/` (`runDetailItem`). Same server job module. |
| Model port | `packages/ai/src/ports/`. LM Studio adapter `lmstudio.ts`. Model pick `model-list.ts`. Shared prompt YAML `packages/ai/src/prompt/yaml.ts`. |
| HTTP routes | `packages/server/src/handler.ts`. Static bytes `bundled-assets.ts`. |
| Play UI | `packages/web/src/App.tsx` plus `components/` (quick bar `BottomBar.tsx`, world tree `WorldPanel.tsx`). Chat text is `projection.ts`. |

## Checks
```
bun install
bun run gen:registry      # rewrite packages/core/src/registry.generated.ts (committed)
bun run gen:generators    # rewrite packages/content/generators/embedded.json
bun run check:registry    # fail if the registry is stale
bun run typecheck         # gen:registry, then tsc --noEmit
bun run lint
bun test                  # no network
bun run check:licensing
bun run check:denylist
bun run check:import      # committed goblin and skeleton slices; no Foundry clone
bun run dev               # server + web, --watch, no browser
bun run build:win         # dist/gm-engine.exe (build:linux → dist/gm-engine)
EVAL_LIVE=1 bun run eval  # Phase 2 live evals; unit tests never do this
```
Import from a Foundry tree (not CI): `bun run --filter @gm-engine/content import -- --foundry <path>`.

## Hard rules
1. **Everything is a command.** Every state change is a `Command` with a zod schema, sent as a `CommandEnvelope` to `execute()`. No UI-only writes. AI tool defs are generated from the schemas.
2. **Events are the truth; one SQLite file per campaign.** The projection updates in the same transaction as the insert. Rebuild from the log must equal live. Rolls are stored as faces and never re-rolled.
3. **Rewind and undo delete events** (file backup first; a failed backup aborts). Undo deletes the latest action's whole `caused_by` tree. Never append inverse events. Branch copies the file.
4. **The GM has final authority.** Pins block runner writes (`engineSet` skip-and-note). Only `override` (GM) writes a pinned path, and it fires nothing. A table actor's direct write to a pinned path is `pinnedByPlayer`. `{kind:"engine"}` skips that check. `pin`, `unpin`, `reveal`, `killEntity`, `undo`, `rewind`, `cancelAction`, `upgradeTemplate`, `override`, `setField`, `addFeature`, `editFeature`, `removeFeature`, `pinFeature`, and `rerollHost` are GM-only. Players may `say` and run their own PC's activities. Players never get undo. The AI writes only through `propose` / `assistantNote` and never overrides. The local console is `{kind:"gm"}`. The server sets `actor` and ignores a client-supplied actor.
5. **Game systems are activities, steps, and hooks.** No rule decisions elsewhere (plumbing and pure math are fine). No generators or `yield`: `run(a, step)` returns `{do, next}` / `{do?, done}`; outputs sit at `a[step.as ?? step.kind]`. Seven hook kinds. `modifier`, `before`, `after`, `timing`, and `reaction` name an exact step kind. `iwr` does not name a step. `tag` is a participation flag (`no-perception`, `cannot-act`, `no-occupancy`, `out-of-turn-order`, `out-of-encounter`) read by `hasTag` while `when` matches. It is not stored. No code in content. A condition is `fields.attributes.<slug>` plus hooks on the World. Consequences are World `after` hooks. Turns are `start-turn` / `end-turn`. Unresolvable rules become `needsDecision`. A new step type needs two real uses.
6. **Policy, not trust.** `policy()` runs once in `execute` before the handler. `PERMISSIONS` maps each command kind to actor kinds (`gm`, `player`, `ai`), named scope checks, and `overrideApplies`. The dispatcher does not branch on command names. `{kind:"engine"}` is a superuser: allowed with no table lookup and no scope checks. `engine` is not a row actor. A denial is an empty-patch `denial` event plus a Debug trace entry. Visibility is a read filter, not a permission.
7. **Fields vs notes.** The engine reads only `fields`. Notes never restate numbers. Effective stats come from `effective()` and are never stored.
8. **`packages/core` is pure.** No I/O, `Math.random`, `Date.now`, network, or LLM imports.
9. **Licensing.** ORC + remaster only. Reserved Material stripped. Denylist must pass. No "Pathfinder" in names, UI, or domains. Do not hand-edit generated content. A duplicate kind fails the build. Copy nothing from another VTT.
10. **Memory is derived** from the log and deleted with its source events. The engine never reads it.
11. **No secrets.** Keys from env. Unit tests never touch the network.
12. **One Bun binary.** Bun APIs only. Data paths from the user data folder or `--data-dir`, never the exe or cwd. Bind `127.0.0.1` unless `--lan`.
13. **Remaster only.** Ambiguous rules: log them in `docs/rules-questions.md`, use the Player Core / GM Core reading, and cite it.
14. **Pre-release: no migrations.** Bump `schema_version`. Older files open as `unsupportedSchema`. From the first release: never delete prod data; migrations are additive.
15. **No test content ships.** Fixtures live in `packages/core/src/__fixtures__/` (`withTestActivities`). No shipped id starts with `test-`.
16. **Scope guard.** If a feature needs more than a command plus a minimal view, stop and ask Bradley.
17. **Core does not name content.** Runner, `execute`, hook infrastructure, `legal` / `legalCommands`, trace, store, server, protocol, and the web model never branch on a specific rule, condition, activity, item, label, trait, or slug. Rule behavior is data. `packages/core/src/rules/no-content-names.test.ts` scans those files (allowlist empty). Activity and step files may read their own params.

## Recipes
**Add a command.** `<kind>.command.ts` under `packages/core/src` (not `__fixtures__`), `export default define*`. Add the kind to `COMMAND_KINDS` when TS requires it. Add a `PERMISSIONS` row (`actors`, `scopes`, `overrideApplies`). `bun run gen:registry`. Slash is `/<commandKind>` only. No aliases, no slash files. Tests: schema accept/reject, policy per actor, events, undo (fast path equals rebuild), fold equals live.

**Add a rule module.** World hooks in `packages/core/src/rules/core/<name>.rules.ts`, or an activity / step file as in "Adding a kind" below. Do not branch the runner on the name. `forbid` (`rules/before/forbid.beforeop.ts`) rejects a `startActivity` before any activity entity, `activityStarted` event, action spend, or reaction is written.

**Add a server route.** Read routes go in `packages/server/src/handler.ts` and return JSON. A write is a command through `store.apply`, not a side path. Stamp `actor: {kind:"gm"}`. Cover it from `packages/server/src/*.test.ts` with `--data-dir`. Linking and detail progress stay in `model-jobs.ts`.

**Bump the schema.** Change `SCHEMA_VERSION` in `packages/core/src/types.ts` only when stored shape changes. Do not add a migration. Opening an older file is HTTP 409 `{ ok:false, reason:"unsupportedSchema", found, supported }` (including `/ws` before upgrade). Update tests that assert the number. Trace, the debug toggle, and refactors do not bump it. It is 19.

**Adding a kind.** `<kind>.step.ts` / `.command.ts` / `.hook.ts` / `.activity.ts`, `<op>.beforeop.ts`, or `<name>.placeholder.ts` anywhere under `packages/core/src` except `__fixtures__`. `export default define*`. Add the kind to its union and const array when TS requires it. Then `bun run gen:registry`. `buildRegistry` throws on a duplicate (it names both files), a missing handler, an unknown kind, or a case-only command collision. A command with no permissions row fails the matrix test.

## Traps
- `process.argv` is `[exe, ...flags]` compiled and `[bun, script.ts, ...flags]` via Bun. Skip the script path only when it is not a flag.
- `--port` defaults to 7777 (a free port if busy, with a warning). An explicit busy port fails. `--port 0` is random. Tests pass `--data-dir`. Loopback accepts any `Origin`. `--lan` binds `0.0.0.0` and allows same-origin or `--allowed-origin`.
- `createApp` takes injected HTML so tests stay offline. `@types/bun` types `.html` as `HTMLBundle`; a text import needs a runtime `typeof === "string"` check. The service worker is registered only in a secure context, is network-first for HTML, and never intercepts `/api` or the WebSocket.
- Quick actions come from `legalCommands` through the same `prepareActivity` gate as `execute`. Do not hard-code per-activity rules there.
- The tracer is optional (`trace` on the run context). Entries are plain JSON and are not written to the campaign DB. The server sends `{ type: "trace", ... }` only to sockets with debug on, and builds a trace only when at least one socket on that campaign has debug on.
- `POST /api/campaigns/:id/commands` body is `{cmdId, source:"player", visibility, command}`. `POST .../slash` parses in core and runs as the GM. `setField` / `pin` paths are entity-relative (`fields.hp.current`). A GM `setField` is sent as `override {inner}`.
- Undo and rewind set `resync: true` and the socket sends `{type:"resync"}`. Other commands push `{type:"events", events}`. Clients may send `{type:"sync", after:seq}`.
- Core stamps `ts` as `""`. Ids: `ent_<cmdId>`, `map_<cmdId>`. Engine follow-ups use `eventCmdId` `${cmdId}:c<n>`. Pin paths prefix-match (`pathsConflict` strips a leading `fields.`).
- Every rolling event patches `["rng"]` (PCG32). Tests call `seedRng`. Loop guards: 200 steps per action, depth 16, then `depthLimit` and nothing written.
- CI is `workflow_dispatch` only. Linux and Windows jobs run checks, not builds. No CI artifacts or releases. Windows: `winget install Oven-sh.Bun`, then copy `bun.exe` to `bunx.exe`. Line endings are LF. The `anevilman` gh account must be active to push `.github/workflows/*`.
- `LMSTUDIO_URL` default `http://127.0.0.1:1234`. `LMSTUDIO_MODEL` unset picks the first loaded `llm` or `vlm`. Timeout default 600000. `max_tokens` default 10000. One detail run at a time (HTTP 409). Replay, rewind, rebuild, and undo never call the port.
- Creature immunity, weakness, and resistance are `iwr` hooks on an effect. HP damage is a `resolve-damage` activity: immunity, weakness, shield block, resistance, then damage. `applyShieldBlock` no-ops unless a parent activity has `fields.shieldBlock`.

## Tests
Every command: schema, policy per source, events, undo, fold/rebuild equality. Detail-pass tests use a fake `ModelPort` and an in-process mock HTTP server. Rules: scripted-dice files named after the rule, plus fast-check properties. Milestone cases are in `docs/plan/milestones.md`.

## Don'ts
- Don't let any model output a number the engine trusts.
- Don't put rules logic in `ai/`, `server/`, or `web/`, and don't import OGL, legacy content, or Paizo lore.
- Don't add a UI control that doesn't map to a command. The chat Debug toggle is the exception (per-connection view preference, not a command).

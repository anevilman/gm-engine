# Milestones

Every milestone ends green on `bun run typecheck && bun run lint && bun test`. CI is manual and runs checks only; the Windows exe is built locally (`bun run build:win`). Unit tests make no network calls.

**Current milestone: M12.1** (Feature attributes). M0–M9, M11, and M12 are done. M13 (History and the calendar) follows M12.1. M10 (Prep edit, pin, and reroll) is not started. Combat (hooks, step queue, the M5 fight) is the rules base and is not rebuilt.

## Done (details in git history)
- M0: scaffold, licensing gates, hello-world exe — `adc7446` (CI: `a1035f6`)
- M1: world store, commands, policy, undo/rewind, pins, debug page — `fc26ccc`
- M2: rules core I (authority, RNG/dice, modifiers, `effective()`, checks/degrees, effects) — `330732a`
- M3: rules core II (step queue, hooks, decision pauses, Shield Block) — `33947ca`
- M3.1: per-file registries, hooks on any bearer with reach — `f5f1885`
- M3.2: activities (step-indexed `run`, shared queue, named outputs) — `ed79662`
- M3.3: slash from the registry (no aliases), conditions as attributes, consequences as World hooks, turns as activities, no test content shipped — `de67bb7`
- M4: ORC import, goblin warrior only (versioned templates, generated Goblin Scuttle, strike traits, MAP, Stride/Step, initiative) — `6c193aa`
- M4.2: real UI + minimal `legalCommands` (React F&F layout at `/`, debug page at `/debug`, WebSocket seq resync)
- M5: one combat (Stand, Drop Prone, recovery checks, frightened, nonlethal, dying/wounded, skeleton resistance, `legalCommands`, fighter vs skeleton demo)
- M6: map hierarchy, generation tags, campaign root — `49f6d48`
- M7: GM role, one permissions table, denial log — `3492921`
- M7.1: engine actor bypasses the table; `overrideApplies` is a row flag — `4ea76fc`
- M8: generator format and seeded runner (generate activity, fixture pack)
- M9: world generators, picker, and structure roll
- M11: ModelPort and the linking pass
- M12: Detail pass

## Upcoming
**Constraints that apply to every slice:** the GM has final authority; players never get undo; the AI writes only through `propose` / `assistantNote`; local models only (no Jev, no hosted models); `ModelPort` is the structured-output port for the linking pass and the detail pass (LM Studio on the GM's PC); `ImagePort` is still TBD; core never handles content by name (hard rule 17); every write is a command in the log; unit tests make no network calls (fakes for model ports, a local mock HTTP server for the LM Studio adapter). Replay and rewind never call the model.

Non-combat world generation comes first. The GM console's Run mode, combat integration, and the optional player view come last.

Open questions still in generators.md (tag vocabulary, history dates/participants, reroll scope, competing triggers, suggest-while-away) should not block a slice: each slice picks a conservative default, documents it, and stays easy to change. Quotas reroll up to 8 times and then flag; they do not force a partial. The detail-pass ancestor cutoff is `ANCESTOR_TOKEN_BUDGET` (1500 tokens, estimated as characters / 4).

## M6 — Map hierarchy, generation tags, campaign root
**Goal.** The world data model matches generators.md, with no generators yet.

**Deliverables.** `campaign.worldMapId` is the authoritative root (maps do not know they are the root; the engine never finds the root by tag). `setWorldMap` sets it. Maps store `parentMapId`, set only by create and move events; the root has none. `children` is an ordered list derived in projection (`mapChildren`, by `linkSeq` then id) from those events, never stored on its own. `linkSeq` is the ordering key those events write. Generation tags live in `generationTags`, separate from PF2e traits, and rules hooks never match them. Maps and entities carry `prompt`, name, and description. Generated maps and entities start GM-only (`visibility: "gm"`) until `reveal`.

**Exit.** Commands build a map tree; rebuild-from-log equals live; `children` order matches create/move; moving a map updates parent and children; a generation tag never trips a rules hook; the no-content-names scan still passes.

## M7 — GM role, policy, and leftover Jev/director names
**Goal.** The code matches hard rule 4, and the old AI-as-GM types are gone.

**Deliverables.** `Actor` `{kind: "gm"}` and authority `gm`. Permissions are a typed constant table in code: each command type maps to allowed actors plus named scope checks (`ownsTarget`, `revealedOnly`, `isOwnTurn`, and the like) and `overrideApplies`. The dispatcher checks that table once, before validation, and does not branch on command names. The engine actor `{kind:"engine"}` is a superuser and bypasses the table: no row lookup and no scope checks. `engine` is not listed on the rows. The server sets `actor` from the connection; the client cannot pick one. Denials are logged. Accepted proposals run as the GM with `causedBy` the proposal. Visibility is a separate read-side filter, not a permission check. AI may only `propose` / `assistantNote` (even if those commands land later). Players can `say` and run their own PC's activities; no undo, rewind, override, or pin. Rename `director` / `jev` off `Actor` and out of `packages/ai` (use `assistant` / `npc:<id>`). Existing tests run as the GM actor. This is the right place for that cleanup: the types change here anyway.

**Exit.** The permissions matrix test (every command type × gm / player / ai, including the named scope checks) is green. An engine actor is allowed on a command the table would deny. A player actor is rejected on undo/override/pin. Denials show up in the log. No remaining `jev` or `director` identifiers in code (docs already dropped them).

## M8 — Generator format and seeded runner (no AI)
**Goal.** Any generator is one weighted table that the engine can load and roll, replayably, with no model involved. The runner is the `generate` activity.

**Deliverables.** YAML compiled to JSON, zod-validated at load, errors with generator id and line. Compact `run` grammar parses to the same object as the long form. Weighted and dice-range entries. Run modes: count, for each, chance, pick, unique, at-most/at-least, scope/attach, ref (`deferred` is recognized and skipped or stored, but does not fire until M14). `generate` / `rollTable` as an activity and steps. Dice from `WorldState.rng`, faces stored, rebuild-from-log exact. Licensing on every table (`ORC` | `own` | `user`); denylist and `check:licensing` cover them. Small fixture pack only (no shipped world yet). Rule 17: core never branches on a generator id.

**Exit.** A fixture generator rolls the same tree from the same seed. Invalid YAML reports id and line. Each `run` string in generators.md parses to the same JSON as the long form. Depth limit rejects runaway recursion. Quota default (reroll then flag) is tested and documented.

## M9 — World generators, picker, and structure roll
**Goal.** The GM picks a world generator and a seed and gets a framework map tree, still with no AI.

**Deliverables.** A generator is a world generator when an entry outputs a map tagged `world`. That tag string lives in `WORLD_GENERATOR_TAG` at the catalog edge. The picker lists exactly those generators (`id`, label, license). `createWorld` is the GM command: optional `seed`, then the `generate` activity with the root left unparented, then the same root checks as `setWorldMap`. It sets `campaign.worldMapId` and, when the new map's effect list is empty, copies the previous root's effects onto it so world rules stay on the campaign root. `runGenerator` still does not change the root. The server embeds `packages/content/generators` and passes that catalog on every apply. `GET /api/world-generators` and `GET /api/generators/:id` are the read endpoints. Shipped content is `world.classic-fantasy` plus the region, settlement, site, faction, and NPC tables it calls, with `as loose` results and `deferred` markers. Deferred runs are recorded and do not fire. Blank names stay blank. NPC entries omit `templateRef`. The full Monster Core ORC import is a gap in this slice. The play UI has a read-only world tree (ui.md).

**Exit.** Pick the starter world generator and a seed; get a tagged map tree with a single `worldMapId`. The same seed rebuilds the same tree from the log. The picker does not list non-world generators. Loose results exist with no parent; deferred entries are recorded but not rolled. The server resolves `world.classic-fantasy`.

## M10 — GM Prep console: browse, edit, pin, reroll
**Goal.** The GM can review a generated world before play, with no model yet.

**Deliverables.** Prep mode: world tree from the children projection, map/entity inspector (name, description, prompt, tags, parent, pins), `reveal`. Reroll from a map or entity down, keeping pins (default for the open reroll-scope question: the entity and its unpinned subtree; links and history stay until those slices exist). Hand-written fields are pinned and survive reroll. No Run mode and no combat UI work in this slice.

**Exit.** The GM generates a world, browses the tree, edits a name, pins it, rerolls that subtree, and the pin holds. Every control posts a command. Projection snapshots cover the tree and inspector.

## M11 — ModelPort and the linking pass
**Goal.** After the structure roll, a local model places loose results and adds relationships, linking only things that already exist.

**Deliverables.** `ModelPort` in `packages/ai/src/ports/` (`complete` returns parsed JSON or a typed failure). The real adapter is LM Studio's OpenAI-compatible server: `POST {baseUrl}/v1/chat/completions`, default `http://127.0.0.1:1234` (`LMSTUDIO_URL`), model from `LMSTUDIO_MODEL` or, when unset, the first loaded `llm` or `vlm` from `GET /api/v0/models` (embedding models skipped; `GET /v1/models` only if that list is unavailable or errors), dummy bearer, `response_format` json_schema, temperature 0.3, `max_tokens` from `LMSTUDIO_MAX_TOKENS` (default 10000), timeout `LMSTUDIO_TIMEOUT_MS` (default 600000). One call at a time. The adapter retries once on empty or schema-invalid content and does not retry a timeout. It never loads, unloads, or switches models. `complete()` may POST twice; the pass may call `complete()` twice; one item is at most four model requests. Linking pass: one placement call per unplaced map or entity, then relationship calls. Code builds candidates (placed maps with any `looseTags`, or any placed map when the list is absent; cap 12 by the seeded RNG). Relationship types and target tags are the data table `LINK_RULES` in `packages/ai` (npc home, faction territory, rivalry, control). The user message is compact YAML: the world root prompt, the item, and the candidates. Generated names are omitted. A name is included when `nameFromGm` is set (`editMap` sets it when the patch sets `name`) or an entity pin path is `name`. Map placement is `moveMap` with `reason`, `model`, `attempt`, and `fallback`. Entity placement is `addLink` with `placement: true` (moves the entity, no link row). Relationships are `addLink`. `parent` is not a link type: the relation schema omits it, validation rejects it, and the pass drops a model link of that type. No matching candidate is `flagLink` (`noCandidate`) and the item stays loose. Both failed tries fall back to a seeded candidate flagged `fallback`. `linkWorld` only logs the start. The server runs the pass after that event, returns immediately, and exposes `GET /api/campaigns/:id/linking` plus a `linking` websocket frame. A second start while running is rejected. `progress.error` stays only while a problem is unresolved. Each failed pass try is stored on the decision as `failures` (`attempt`, `kind`). A relationship is not added when that source and target are already linked. Each decision is its own engine command with `causedBy` the `linkWorld` seq, so undo of that tree removes the pass. Replay and rewind fold patches and never call the port. Shipped `world.classic-fantasy`: waystone `as loose[region]`, factions `as loose[region,settlement]`, wanderers `as loose[settlement,site]`. The World view's Link button posts `linkWorld` and shows reasons, fallback, and loose / noCandidate. Editing waits for M10.

**Exit.** A fake port places loose factions and NPCs; inventing an entity is rejected. `as loose[tags]` parses and only matching maps are offered; an id outside the enum is rejected. Replay and rewind never call the port (decisions are in the log). The same seed plus the same fake yields the same parents and links.

## M12 — Detail pass
**Goal.** One item at a time, the model names and describes a place or creature. The prompt asks it to keep the meaning of text that is already written.

**Deliverables.** `detailItem {id}` logs the start for one map or non-activity entity and does not call the model. The server runs that item, one campaign at a time. One `complete()` per item, at most twice, so one item is at most four model requests. The schema is strict `{ name: string (1..60), description: string (1..800) }` when both fields are open. `name` is omitted when the name is already filled and the item has no `detailReview`, or when the name is GM-written or pinned. `description` is omitted when `descriptionFromGm` is set or the description is pinned. A later run on an item that already has a `detailReview` may replace the previous AI-written name and description. Temperature is 0.3. `max_tokens` is `LMSTUDIO_MAX_TOKENS` (default 10000). The user message is compact YAML: `item` (id, kind, tags, prompt, description); nested `ancestors` (outermost first, `children` only along the path, fields id, name, description, prompt) trimmed to `ANCESTOR_TOKEN_BUDGET` (1500, characters / 4, farthest first); `siblings` for maps with the same `parentMapId` or entities on the same host, only those with a `detailReview`, budget `SIBLING_TOKEN_BUDGET` (800), later siblings dropped first, then descriptions cut; `taken_names` for other written names, siblings first, then nearest ancestors' relatives, cap 80. Empty fields and empty sections are omitted. There is no `links` section. A blank name, a `map_` or `ent_` prefix token, or a name equal to a map or entity id (trimmed, case-insensitive) is a failed try (`rejectedDetailName` in `packages/core/src/narrative.ts`) and the retry says the name must be a short proper noun, never an id. A longer name that only contains an id is kept. `notesLint` rejects HP, AC, DC, damage, level, dice, and to-hit patterns. A non-blank generated name stays until the item has been detailed. A description may replace existing text. The code does not truncate a description over 800 characters. A colliding name (case-insensitive, trimmed, every map and entity) is retried once with those names added to `taken_names`, then left blank with `flag: "nameCollision"`. The pass does not invent a replacement name. `fillDetails` writes `name` and `description` only, with `reason`, `model`, `attempt`, `failures`, and `causedBy` the `detailItem` seq. `GET /api/campaigns/:id/detail-item` and a `detailItem` websocket frame report `{ running, id, ok?, error?, name?, description? }`. A total failure keeps the error. A second start while running is HTTP 409 `{ detail: "detail already running" }`. Endpoint failures stay on that record. Undo of the `detailItem` tree removes that item's fill. Replay and rewind fold patches and never call the port. The World view's Detail button posts `detailItem` for that row. It reads Redetail once a `detailReview` is stored, and the row shows Detailing... while that id runs. The inspector shows the result or the error. The tree and inspector show the filled name and description, the reason, model, and attempt, and the flags `nameCollision`, `skipped`, `pinned`, and `failed`. Editing waits for M10. `editMap` of `description` sets `descriptionFromGm`. `SCHEMA_VERSION` is 18.

**Exit.** Fixture + fake: blanks get names; pre-filled names stay until the item has a detail record; a numeric HP/AC in a description is rejected and retried. A child prompt can include an ancestor name that is already written. A unique-name collision retries once, then leaves the name blank and flags `nameCollision`. GM-written and pinned fields stay. A description may replace existing text. A description over 800 characters is rejected and not truncated. `Underworld` and `Worldspire` are kept when the root id is `world`; a blank name, a `map_` or `ent_` prefix token, and a name equal to an id are not. One item sends at most four model requests. The same fake yields the same prose. Replay, rewind, rebuild, and undo never call the port. Per-item progress and a second start (409) are covered. Ancestor prompts past the token budget are trimmed. The tree view shows Detail, Redetail, and Detailing... on each map and entity.

## M12.1 — Feature attributes
**Goal.** Generated maps and entities carry concrete, rolled details (height, eye color, speech mannerisms, climate) so the detail pass, later image prompts, and later conversations have specifics to work from instead of vague prose.

**Deliverables.**
- **Stored shape.** A new optional list `features` on both maps and entities (not `attributes`: creatures already use `attributes` for PF2e conditions). Each feature is an object: `{ id, type, name, value, tags, sourceGeneratorId?, sourceEntryIndex?, pinned? }`. `id` is `fea_<n>`, assigned by code. `type` is the slot (`eye_color`, `height`, `mannerism`). `name` is the display label. `value` is one string, never a list. When one feature needs several values, the `features` list holds several objects with the same `name`, one per value. `tags` classifies the feature for consumers (`appearance`, `visual`, `speech`, `conversation`).
- **Generator output.** A third entry output, `attribute`, beside `map` and `entity`. An attribute entry names `type`, `name`, `value` (one string), optional `tags`, and `weight` like other entries. Running it creates no map or entity: it appends one feature to whatever map or entity ran it (the host of the `run` line). Its `run` line uses the existing compact syntax (`1 attr.npc-eyes`, `1d2 attr.npc-mannerism`, `30% attr.npc-scar`, `unique`). An attribute result cannot be `as loose` or deferred; the loader rejects those.
- **Duplicates.** The existing `unique` modifier only stops the same entry repeating. For a type that should hold one value (for example `eye_color`), the attribute generator sets `single: true` at the generator level. A roll that would add a second feature of a single type to the same host is skipped. Default: features of the same name stack as separate objects, each with its own value.
- **Pins.** A feature is pinned with `pinned: true` on the feature itself, so maps and entities work the same way (maps have no `pins` list today). A reroll of the host keeps pinned features and replaces the rest. GM-edited feature values are pinned automatically.
- **Commands.** Generator writes are logged engine events with the dice, so replay reproduces the same features. The GM can add, edit, remove, and pin a feature by command (GM-only). The AI never writes features directly.
- **Detail pass.** The detail user message gets a `features:` section for the item: one line per feature, `type: value` plus its tags, omitted when empty. The system prompt says to use these features and not contradict them or invent new physical traits. Ancestors' features are not included (token budget).
- **Starter content.** A few attribute generators for NPCs (`attr.npc-eyes`, `attr.npc-height`, `attr.npc-mannerism`) and one for regions (`attr.region-climate`), wired into the existing NPC and region `run` lists. License `own`.
- `SCHEMA_VERSION` bumps from 18 to 19 (no migrations or aliases).

Attribute generator example:

```yaml
id: attr.npc-mannerism
name: NPC mannerism
license: own
entries:
  - weight: 2
    output: attribute
    type: mannerism
    name: Mannerism
    value: clips his sentences
    tags: [speech, conversation]
  - weight: 1
    output: attribute
    type: mannerism
    name: Mannerism
    value: repeats the last word you said
    tags: [speech, conversation]
  - weight: 1
    output: attribute
    type: mannerism
    name: Mannerism
    value: smiles before answering
    tags: [speech, conversation]
```

Parent entry calling it:

```yaml
    run:
      - "1 attr.npc-eyes"
      - "1 attr.npc-height"
      - "1d2 attr.npc-mannerism"
      - "30% attr.npc-scar"
```

**Exit.** A fixture world with a fixed seed gives NPCs and regions the same features every run. An attribute entry creates no map or entity. A `value` that is a list is rejected by the loader. Two features with the same name on one host are both stored. A second feature of a `single: true` type on the same host is skipped. A pinned feature survives a reroll of its host. The detail prompt for an item with features includes the `features:` section, and an item without features omits it. Replay and rewind never call the model. Schema 18 campaigns open as `unsupportedSchema`.

## M13 — History and the calendar
**Goal.** The world has a past and a scheduled future, tracked in days.

**Deliverables.** Campaign clock in days. Past history: fixed events rolled at creation. Future: scheduled events with precondition hooks that watch entity changes. When the clock reaches an event, it fires as a logged event that changes state; narration can be a placeholder until M16/M18. Invalidated events are flagged; replacement events are rolled from tables and recorded as pending proposals (the inbox in M16 is what the GM accepts them through). The GM can pin an event as fixed fate. The model fills participants from existing entities only. Finer time (hours, rounds) is unchanged and only used when players are present (combat already has rounds).

**Exit.** Advancing the clock fires a scheduled event and writes state. Killing the subject flags a later event and does not fire it. A pinned event still fires. Rebuild-from-log keeps the clock, the schedule, and the fired events.

## M14 — Deferred generation, on-enter cascade, autonomy
**Goal.** The framework fills in locally when something is needed, not up front.

**Deliverables.** A `deferred` run attaches a pending-generator hook (data, not a named branch in core). Triggers: on enter, on first look, on clock, manual. On-enter cascade: entering a map fires that map's pending hooks; non-deferred children run fully and recursively; the cascade stops at a child marked `deferred`, which becomes a new pending hook. Autonomy per trigger: auto / suggest / off, set on the world generator, adjustable by the GM; fully automated means auto everywhere. Suggest queues a pending proposal (inbox in M16). The hook is consumed when it fires; seeded dice make replay reproduce it. The GM can fire early, reroll, edit, or cancel; hand-written content stays pinned. Defaults: competing triggers — first logged event wins; suggest-while-away — wait in the inbox, do not block the map.

**Exit.** Entering a map generates its deferred NPCs; a deferred child stays pending; the hook does not fire twice; replay matches. Off-mode does nothing until the GM clicks generate. Core still names no generator.

## M15 — Consistency check
**Goal.** After generation (or a deferred run), catch broken structure in code and broken prose with the model.

**Deliverables.** Code checks: every non-root map has a `parentMapId` that exists (or is still loose and flagged), no cycles, no dangling links, history dates are in order. An AI pass flags prose contradictions for regeneration. Findings show up in Prep.

**Exit.** Each code check has a failing fixture that is reported and a fixed fixture that is clean. The fake model flags a planted contradiction. The GM can reroll or edit from a finding.

## M16 — During-play approvals inbox
**Goal.** After initial generation, every AI write goes through a proposal the GM accepts, edits, or rejects.

**Deliverables.** `propose`, `acceptProposal`, `rejectProposal`, `assistantNote`. Policy: `source: "ai"` may hold only `propose` and `assistantNote` (plus auto-delegated commands from autonomy). Dice roll at accept, never at propose; stale proposals (`basisSeq`) are rejected. Undo of an accept removes its tree. Inbox UI in Prep and, once it exists, Run: accept, edit, reject, reason log. Covers history replacements, suggest-mode deferred runs, and later assistant actions. Initial generation still does not wait on approval.

**Exit.** A fake proposal, edited and accepted, runs as the GM with `causedBy` the proposal. Reject logs a reason. Dice are absent until accept. An AI `setField` / `override` is denied.

## M17 — Image maps
**Goal.** A map can have at most one image, generated locally or supplied by the GM, with a grid the GM aligns for combat.

**Deliverables.** `ImagePort` (contract TBD with LLM Chat Dev Bot; tests use a fake). `generateMapImage` is a GM command (or an AI proposal). Asset store `campaigns/<id>/assets/`, content-addressed, cache key = hash of (model, prompt, size, seed, style). The event stores the asset hash and request, not bytes; replay never calls the port. GM-supplied files use the same store. Map = image + `gridAlign` overlay (origin, square size); tokens sit on squares; optional blocked squares; no walls or LOS. Image generation is optional decoration; the map exists without one.

**Exit.** Generate (or attach) an image, align the grid, place a token, reload: same image, no new generation. Cache hit on the same request. A second `generateMapImage` replaces the one image. Grid-align math tests pass.

## M18 — Run console, combat integration, assistant at the table
**Goal.** The GM runs a session in the same app: the generated world, the existing M5 combat, and a local assistant that only proposes.

**Deliverables.** Prep | Run toggle (view setting). Run mode: map (image + grid if any), initiative/combat tracker where the GM drives every creature, log/chat with Debug, decision cards, `legalCommands` quick actions (reuse the M5 UI). Two-tab Playwright smoke of the M5 fight on the compiled exe, now from the console. Assistant: ask box, rules lookup with citations (auto, GM-only), NPC voice as `say` proposals, session notes, autonomy settings, optional tactic suggestion only if the GM asks. The AI never takes a turn.

**Exit.** The GM preps a world, switches to Run, plays the M5 fight from the console in two tabs; every action is a logged command. A rules question returns a cited lookup. "Voice the innkeeper" proposes a `say` the GM accepts. Existing combat unit tests still pass.

## M19 — NPC memory and session recaps
**Goal.** An NPC remembers only what it perceived, and recaps land in GM notes (memory.md).

**Deliverables.** Derived memories from `event_perceivers`; latest-N + tags + FTS5; rewind/undo deletes memories derived from deleted events; `editMemory` / `pinMemory` are GM-only. Session recap written to GM notes through a proposal.

**Exit.** Isolation test: NPC B's memory never enters NPC A's prompt. Rewind deletes derived memories. Talk, leave, return two scenes later: the NPC recalls only what it saw.

## M20 (optional) — Player view
**Goal.** Players can join from their own devices, seeing only what has been revealed, with no undo.

**Deliverables.** `/play`: revealed entities only, own PC card and quick actions, chat filtered by visibility. No undo, rewind, override, or pin. Reuses the mobile tab layout.

**Exit.** Visibility leak tests are green. A player on a second device sees only revealed things and can act for their own PC.

---

**Phase 1 exit (through M10):** the GM picks a world generator, gets a deterministic framework, reviews it in Prep, pins and rerolls, and the log rebuilds the world. No model required.

**Phase 2 exit (through M18):** the same world is filled, linked, historically scheduled, and locally expanded at need; the GM accepts mid-play AI changes; maps can have images; the GM can run the M5 fight from the console.

**Left out of this list, on purpose.** Theater-of-mind combat, a character builder, fog of war, walls/LOS, and vector memory stay out of scope (overview.md).

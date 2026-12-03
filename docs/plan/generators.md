# Generators and world generation (draft design)

**Status: the table format, the seeded runner, and the linking pass are in the engine.** Detail and history narration are not built. The campaign root, map parent, sibling order, generation-tag fields, `looseTags`, and `links` are engine state. Open questions are collected at the end.

## Goals
- **Hybrid world.** The skeleton of the world is generated up front, so it feels alive without the players. Detail can come later.
- **Never AI alone.** Data-only generator tables give the structure (tags, prompts, optional names and descriptions). The AI fills in details and links things.
- **Local models only**, through `ModelPort` (ai.md).

## The world
- A campaign has **exactly one root map**, the world map. It is stored as `campaign.worldMapId`, not as a property of the map. Maps don't know they're the root. The engine never finds the root by tag; the campaign field is authoritative. `setWorldMap` changes it.
- Maps store `parentMapId`, set by the create/move event. The root has none; only the campaign points at it. `children` is an ordered list derived in projection (`mapChildren`) from `parentMapId` and `linkSeq`, never stored independently, so both directions stay consistent. Create and move write `linkSeq` so sibling order follows those events. Loose results placed by the linking pass just set their parent.
- The `world` generation tag only marks world-generator output and is how the picker finds world generators. When a world generator runs, the campaign points at the map it produced. Continents, planes and the rest depend on that generator's `run` list.
- At creation the world gets primary places, maps, NPCs and factions, plus a **history**, both past and future.
- **Time is tracked in days.** The GM and AI handle finer time (hours, rounds) only when players are present.

## Generators
- Every generator is one **weighted table**. There is no separate "list of generators" type. Dice-range entries are also allowed, so published d% tables can be copied as they are.
- **A roll picks one entry.** There are no arguments and no conditions. Similar variants are separate generators (`npc.villager`, `npc.villager-coastal`).
- **Data only.** Generators never run code. Every roll goes through the engine's seeded dice, so it's logged and replayable.
- **One schema, one runner.** A world generator is an ordinary generator (see World generators). World generators can nest and be rolled on like any other.

## Outputs
- An entry produces a **map**, an **entity**, or one **attribute** feature on the host whose `run` line rolled it.
- An attribute entry has `name`, `value` (one string; a list is rejected), optional `tags`, and `weight`. It has no `kind` and no description. It creates no map or entity. A table is either places or attributes. `as loose` and `deferred` are rejected when the result is an attribute. `single: true` sits on the generator, not the entry. A roll that would add a second feature of that name on the same host is skipped. Without `single`, features of the same name stack as separate objects.
- **A map is a place.** It doesn't need an image to exist. A map has at most one image (ai.md, Image maps).
- Each result has:
  - **name** and **description**. A blank value means the AI writes it in the detail pass.
  - **prompt**: GM-only guidance for the AI. It stays on the map or entity after generation, for rerolls and later AI work.
  - **tags** (below).
  - **run**: sub-generators to run from this result (below). Order inside `run` is significant and executed in sequence.

## Generation tags
- Free keywords assigned at generation on maps and entities (`world`, `settlement`, `coastal`, `faction`, `undead-threat`).
- They live in **their own field and namespace**, separate from PF2e traits (`move`, `attack`, ...), so rules hooks never match them.
- Later generators select by tag: `each map[settlement,coastal]`, `ref entity[faction]`.
- Tags are data. Core never branches on a tag (AGENTS.md hard rule 17).
- **Open:** declared vocabulary per world generator vs free strings. Recommendation: declared, with a warning (not an error) on unknown tags.

## Sub-generator run modes
| Mode | Meaning |
|---|---|
| **count** | Run N times, fixed or dice (`1d4+1`) |
| **for each** | Once per map/entity matching tags so far, optionally scoped (`within this region`) |
| **chance** | Run with a % chance |
| **pick** | Roll a table to choose which generator runs |
| **unique** | No repeats, within this run or world-wide |
| **at-most / at-least** | World quotas. Reroll up to 8 times, then flag. Do not force a partial (see Quotas) |
| **scope / attach** | Child of the current result, `loose` for the AI to place (optionally `loose[tags]` to limit the allowed parents), or attached to a named ancestor by tag |
| **ref** | Point at an existing map/entity by tag instead of creating one |
| **deferred** | Don't roll now; attach a pending-generator hook instead (see Deferred generation) |

## Syntax
- Author in **YAML**, compile to **JSON**, validate with **zod** at load. Errors report the generator id and the line.
- A compact `run` string grammar parses to the same JSON object the long form uses:
  - `1d4 npc.villager`
  - `30% site.sea-cave as loose`
  - `pick table.village-trouble`
  - `1 npc.captain unique`
  - `each map[settlement] town.market`
  - `ref map[region]`
  - `deferred 2d6 npc.villager`
- Load is parse, expand, validate. YAML is parsed with source lines, compact `run` strings expand into objects, zod checks the table, then generator id references resolve. The runner only sees the typed object. A load error is `{ generatorId, line, detail, file? }`. `scripts/compile-generators.ts <dir>` writes a sibling `.json` for each YAML file. The runner does not read the files itself; `ExecuteOptions.generators` is the catalog.
- The compact string and the long form normalize to the same object. Absent fields are the defaults: attach is child (so `as child` is omitted), not deferred, not unique. `unique` with no scope is `run`. `unique: true` in the long form is the same.
- A run has one head: `pick <id>`, `ref <selector>`, `each <selector> [within <selector>] <id>`, `<n>% [count] <id>`, or `<count> <id>`. `deferred` may prefix any of those. Modifiers, in any order, are `unique [run|world]`, `at-most <count>`, `at-least <count>`, and `as loose`, `as loose[<tag>,...]`, `as child`, or `as ancestor[<tag>]`. A selector is `map[tag]` or `entity[tag]` with comma-separated tags. A count is an integer ≥ 1 or a dice formula.
- Examples of the object (only present keys): `1d4 npc.villager` is `{ count: { formula: "1d4" }, generator: "npc.villager" }`. `30% site.sea-cave as loose` is `{ chance: 30, generator: "site.sea-cave", attach: "loose" }`. `1 npc.captain unique` is `{ count: { fixed: 1 }, generator: "npc.captain", unique: "run" }`. `each map[settlement] town.market` is `{ each: { kind: "map", tags: ["settlement"] }, generator: "town.market" }`. `ref map[region]` is `{ ref: { kind: "map", tags: ["region"] } }`. `deferred 2d6 npc.villager` is `{ deferred: true, count: { formula: "2d6" }, generator: "npc.villager" }`. `2 faction.company as loose[region,settlement]` is `{ count: { fixed: 2 }, generator: "faction.company", attach: "loose", looseTags: ["region", "settlement"] }`.
- Every table has `license`: `ORC`, `own`, or `user`. `check:licensing` and `check:denylist` scan `packages/content/generators` and `packages/core/src/__fixtures__/generators` the same way they scan other content. Shipped tables live in `packages/content/generators` (`license: own`). The fixture pack under the core fixtures directory is for the runner tests and is not a world generator. An optional table `name` is the picker label; a blank or missing name means the label is the id.
- An entry has `weight` or `range`, not both. A table is all weights or all ranges. Overlapping ranges are a load error. A gap is allowed; a roll that lands in a gap is an invariant. Map `kind` is a map kind (default `site`). Entity `kind` is `npc`, `creature`, `item`, or `feature` (default `npc`). A blank `name` stays `""`.
- Generator ids are dotted (`fixture.pocket`, `npc.villager`). A self-reference is allowed. The depth limit breaks the cycle.

World generator example (its entry outputs a map tagged `world`):
```yaml
id: world.classic-fantasy
entries:
  - weight: 1
    output: map
    tags: [world]
    prompt: "High fantasy, old empires in decline."
    run:
      - "1d3+2 region.temperate"
      - "each map[region] settlement.capital"
      - "2d4 faction.major as loose"
```

Ordinary generator example:
```yaml
id: settlement.fishing-village
entries:
  - weight: 3
    output: map
    kind: settlement
    tags: [settlement, coastal, village]
    name: ""               # blank: the AI names it
    description: "A cluster of stilt houses over a tidal flat."
    prompt: "Poor but proud. Smells of tar and fish. Distrusts outsiders after a bad harvest."
    run:
      - 1d4 npc.villager
      - 1 npc.harbormaster unique
      - 30% site.sea-cave as loose
      - pick table.village-trouble
      - ref entity[faction]
  - range: [91, 100]       # dice-range entries also work (d% tables)
    output: map
    kind: settlement
    tags: [settlement, coastal, ruin]
    name: "Gull's Rest"
    description: ""
    prompt: "Abandoned after a storm surge. Something still lights the lighthouse."
    run:
      - 1d2 site.flooded-house
```

## World generators
- A generator is a **world generator** when one of its entries outputs a map tagged `world`. That is the existing generation tag, not a generator-level field.
- `WORLD_GENERATOR_TAG` in `packages/core/src/generators/world-catalog.ts` is the one code constant for that tag. Tables carry the tag as data. `listWorldGenerators` returns `{id, label, license}` sorted by id. The runner does not import that module and does not branch on the tag. The server and the web client call the list and `generatorSummary`; they do not compare the tag themselves.
- The world picker lists that query. Non-world generators are only ever rolled (including as sub-generators, and including a world generator nested inside another).
- `createWorld {generatorId, seed?}` is GM-only (`overrideApplies: true`). A missing catalog or an unknown id is `unknownRef`. An id that is not in `listWorldGenerators` is `invariant` (`not a world generator`) and writes nothing. A non-empty `seed` patches `rng` on the root event (`type: createWorld`) before the first roll, via `beginActivity`'s `beforeRoot`. The root `generate` uses attach `unparented` (parent null, `unplaced` false). Table text cannot spell `unparented`; YAML attach stays `loose` or `child`. After that map is placed and before its `run` list, `claimGeneratedRoot` applies the `setWorldMap` checks (region, no parent, no grid) and sets `worldMapId`. When the new map's `effects` list is empty, it copies the previous root's effects so the world rules stay on the campaign root. `setWorldMap` itself only writes `worldMapId`. A failed claim halts the step and persists nothing. `runGenerator` still parents its result and does not change `worldMapId`.
- The server loads `packages/content/generators/embedded.json` (`bun run gen:generators`, and `pretest` / `prebuild` / `dev` refresh it) and passes that catalog on every `apply`. `GET /api/world-generators` returns the picker list. `GET /api/generators/:id` returns `{id, label, license}` for any loaded table, including sub-generators the inspector names. An unknown id is 404 `{ ok: false, error: "not found" }`.
- Shipped `world.classic-fantasy` (label "Classic fantasy") rolls provinces, a hamlet in each, sites, loose factions and wanderers, one loose waystone, and a deferred rumor. Shrines defer an acolyte. Those deferred generators are not rolled. NPC entries omit `templateRef`. The full Monster Core ORC import is a gap. Blank names stay `""`.
- Typically one entry at weight 1, whose `run` list is the ordered steps. Order inside `run` is significant and executed in sequence. Nesting is just a normal sub-generator call. The world map's tags are `world` only, so `each map[region]` does not also match the root.
- **World size is set explicitly by the world generator** (its counts and quotas). Long local-model runs are accepted.
- The world generator builds a framework, not every NPC: steps can be deferred (see Deferred generation).
- Example `run` order (not hard-coded): landmasses → regions → settlements → sites → factions → NPCs → threats → past history → future history.

## Pipeline
1. **Start.** The user picks a world generator and a seed. Rolling it produces a map tagged `world`, and the campaign sets `worldMapId` to that map.
2. **Structure roll** (tables only). Every roll goes through the engine's seeded dice, logged and replayable.
3. **Linking pass** (AI). Places `loose` results and adds relationships: faction territory, NPC homes, rivalries, control. The user message is compact YAML: the world root's prompt, the item (id, kind, tags, description, prompt), and the candidates (id, tags, parent, description, prompt). Empty fields are omitted. Generated names are omitted. A name is included when `nameFromGm` is set or an entity pin path is `name` (or starts with `name.`). **It may only link existing things; it never invents entities.** Each decision is a logged command: `moveMap` for a map parent, `addLink` with `placement: true` for an entity's map (location only, no link row), `addLink` for a relationship, or `flagLink` when no candidate matches. `parent` is not a link type. The relation schema's type enum is the `LINK_RULES` types, and the pass drops a model link whose type is `parent`. The command stores `reason`, `model`, `attempt`, and `failures` (`attempt` and `kind` for each failed pass try). `fallback: true` marks a seeded choice after two failed tries. A later successful try or that fallback clears the linking progress error for the item. The error stays when the item is still unresolved. One item sends at most four model requests. A link is not added when that source and target are already linked. `linkWorld` is the marker event. Engine follow-ups set `causedBy` to that seq, so undo of the tree removes the pass. Prep can read those reasons. Editing the links waits for M10. Relationship types and the tags they may target are rows in `LINK_RULES` (`packages/ai`), not branches in core.
   - **Placement candidates (`as loose[tags]`).** `as loose[region,settlement]` limits where a loose result can go: the candidates are placed maps that carry at least one listed tag (OR across the list), excluding the item itself and its descendants. Bare `as loose` means any placed map. Tags are stored on the result as `looseTags` so the linking pass can read them later. When more than about 12 maps match, code trims the list with the seeded RNG. If nothing matches, the item stays loose and is flagged for the GM. Code builds the candidate list; the model only picks from it, enforced by a JSON-schema `enum` of the candidate ids.
   - **No names in linking prompts.** The model sees ids, tags, descriptions and prompts. Generated names are left out because they bias small models toward look-alike matches, and naming after linking lets the detail pass name things from their links. `editMap` sets `nameFromGm` when a patch sets `name`. A name pin (`name` or `name.`) counts the same way. Those names are sent. The World view shows names, reasons, fallback, and loose / noCandidate beside ids.
4. **History** (tables + AI). Roll past history events (fixed) and future plans per faction and threat (scheduled, with preconditions). The AI fills in participants from existing entities.
5. **Detail pass** (AI, one item at a time). The GM posts `detailItem` for one generated map or non-activity entity. The user message is compact YAML (empty fields omitted), with a trailing newline. `item` fields are id, kind, tags, prompt, description. `ancestors` is a nested tree, outermost (the world root end of the kept chain) first. Each ancestor lists id, name, description, prompt, and a `children` key whose only entry is the next ancestor down the path to the item. The item's parent has no `children`. The item is not listed under `children`. Ancestor prompts walk `parentMapId` to the world root, then drop the farthest until they fit `ANCESTOR_TOKEN_BUDGET` (1500 tokens, estimated as characters / 4 in `packages/ai/src/detail/prompt.ts`). A single nearer prompt that still exceeds the budget is cut to that many characters. `siblings` follows `ancestors` (or `item` when there are no ancestors). A map's siblings are the other maps with the same `parentMapId`. An entity's siblings are the other non-activity entities on the same host map. Only siblings that already have a `detailReview` are included, never the item. Order is `linkSeq` for maps and id for entities. `SIBLING_TOKEN_BUDGET` is 800 tokens (characters / 4). Later siblings are dropped first, then descriptions are cut. The section is omitted when empty. `taken_names` is a plain list of names already written on other maps and entities: sibling names first, then the nearest ancestor's relatives (that ancestor, its other child maps, and entities on it) outward, then every other written name by id, capped at `TAKEN_NAMES_LIMIT` (80). The item's own name is not listed. The section is omitted when empty. There is no `links` section. Names the GM wrote (`nameFromGm`, set by `editMap` of `name`) or pinned are never changed. `descriptionFromGm` and a description pin are never rewritten. A non-blank generated name stays until the item has been detailed; a later `detailItem` may replace the previous AI-written name and description. The system prompt asks the model to keep the meaning of an existing description. The code does not require the old description to remain in the new text, and it does not truncate a description over 800 characters: that answer is a failed try. `notesLint` rejects stat-like numbers (HP, AC, DC, damage, level, dice, to-hit) from one pattern list in `packages/core/src/notes-lint.ts`. A blank name, a name with `map_` or `ent_` as a prefix token, or a name that equals a campaign id (trimmed, case-insensitive) is a failed try. A longer name that only contains an id is allowed. The next try says the name must be a short proper noun, never an id. A name must be unique in the world (trimmed, case-insensitive). A collision is retried once with those names added under `taken_names`, then the name stays blank and `fillDetails` sets `flag: "nameCollision"`. The pass does not invent a name in code. Each decision is `fillDetails` with `reason`, `model`, `attempt`, `failures`, and `causedBy` the `detailItem` seq. `detailItem` only logs the start. The server runs that one item after the event and stays responsive. One item calls `complete()` at most twice (at most four model requests). Temperature is 0.3 and `max_tokens` is `LMSTUDIO_MAX_TOKENS` (default 10000). The loaded model is chosen by the adapter. `GET /api/campaigns/:id/detail-item` and a `detailItem` websocket frame report `{ running, id, ok?, error?, name?, description? }`. Endpoint timeouts stay on that record. A second start while a run is going is HTTP 409. Replay and rewind never call the port. The World view puts Detail (or Redetail, once a `detailReview` is stored) on each map and entity row and in the inspector. The row shows Detailing... while that id is running. The inspector shows the result name and description, or the error. Flags `nameCollision`, `skipped`, `pinned`, and `failed` stay on the tree.
6. **Consistency check.** Code checks placement, dangling links and date order. Then an AI pass flags prose contradictions for regeneration.
7. **Prep review** (GM). The GM reviews, edits, pins or rerolls. Reroll works from an entity down and keeps pins.

## Approvals
- **Initial generation needs no GM approvals.** Every AI decision is logged with a reason, and the GM reviews it in Prep before play.
- **Approvals apply to changes during play** (ai.md, Approval flow).

## History and the calendar
- **Past history:** fixed events rolled at creation.
- **Future history:** written ahead as **scheduled events with preconditions**. Preconditions are hooks that watch entity changes.
- **Invalidated events:** when player actions break a precondition (the dragon is killed at month 3, so its month-6 attack can't happen), the event is flagged for the GM. Replacement events are rolled from tables and proposed by the AI for GM approval during play.
- **Firing:** when the clock reaches an event, it fires as a logged event that changes state, and the AI narrates it.
- **Fixed fate:** the GM can pin an event so it happens regardless.

## Deferred (local) generation
The world generator builds a framework, not every NPC. The rest is generated locally, when it's needed.

- **Marking.** Any run entry can be marked deferred: `deferred 2d6 npc.villager`.
- **Pending-generator hook.** Instead of rolling, the step attaches a pending-generator hook to the map or entity it would fill. The hook holds the run entry as data.
- **Triggers** use events that are already logged:
  | Trigger | Fires when |
  |---|---|
  | **on enter** | A PC enters the map |
  | **on first look** | The GM or a player opens or inspects the entity |
  | **on clock** | A day passes, or a history event fires there |
  | **manual** | The GM clicks generate in Prep or Run |
- **On-enter cascade.** Entering a map fires that map's pending deferred generators. Everything they produce runs its non-deferred sub-generators fully, recursively. The cascade stops at any child marked `deferred`, which becomes a new pending hook on that result. There is no distance setting. A deferred run can itself defer further; that is how the cascade stops.
- **Autonomy per trigger:** auto / suggest / off. Set per world generator, adjustable by the GM. Fully automated means auto everywhere. Suggest puts the run in the GM's inbox for approval.
- **Same pipeline, scoped.** A triggered run does the structure roll, linking and details for that subtree only, with ancestor prompts and the existing world as context.
- **Runs once.** The hook is consumed when it fires, so it never generates twice. Seeded dice make replay reproduce the result.
- **GM control.** The GM can fire a hook early, reroll the result, edit it, or cancel the hook. Hand-written content in that spot is kept as pinned.
- **Rule 17.** Pending generators are data hooks. Core doesn't know generator names.

## Quotas
The quota number is rolled once. The count is what gets rerolled, up to 8 extra rolls (`QUOTA_REROLL_LIMIT`). A fixed count does not use the RNG, so it stays over the cap and the runner flags `{ code: "quota", detail: "at-most" }` and creates none of that run. `at-least` adds one result at a time, up to 8 extras, and still respects `at-most`. If the count is still short, the flag detail is `at-least`. An `each` list is not dice: if the matches exceed `at-most`, the runner flags and takes none. `unique` rerolls the entry the same way, then flags `{ code: "unique", detail: "entry repeated" }` and skips that placement. `unique` is this run; `unique world` also looks at maps, entities, and features already placed. Quotas count features the same way. Quotas on `ref` and `deferred` are ignored. Flags live on `WorldState.generationFlags` and do not stop the rest of the run.

## Seeded runner
- `runGenerator` is GM-only (`overrideApplies: true`). It starts one `generate` activity on the parent map (`parentMapId`, or `worldMapId`). It does not change `worldMapId`. The root result is a child of that map. The catalog is `ExecuteOptions.generators`. A missing catalog or an unknown id is `unknownRef`. The live server passes the embedded shipped catalog, so HTTP `runGenerator` and `createWorld` resolve those ids. `createWorld` is the command that sets the campaign root; see World generators.
- The activity's first step is `rollTable` (event `tableRolled`: `generatorId`, `entryIndex`, dice on the event). The second is `generate` (event `generated`: `createdId`, `output`, `generatorId`, `entryIndex`, and the nested rolls' dice). Nested tables call the same pick and materialize functions inside that step. They are not child activities, because the host may be a map id. That inner call is the second use of each operation.
- Dice come from `WorldState.rng`. A weighted table rolls `1..sum(weights)`. A range table rolls `1..` the highest range end. A one-face roll still logs `faces`. Fold replays patches and does not re-roll. The same seed and the same catalog produce the same tree. Rebuild-from-log equals live.
- Created maps and entities go through the same node shape as create and spawn: `visibility: "gm"`, `generationTags`, `prompt`, `description`, `sourceGeneratorId`, `sourceEntryIndex`. Ids are `map_<cmdId>_g<n>` and `ent_<cmdId>_g<n>`. A loose map has `parentMapId: null` and `unplaced: true`. A loose entity sits on the world map with `unplaced: true`. A child of an entity is placed on that entity's map; maps are not parented to entities. An attribute result appends `{ id, name, value, tags, sourceGeneratorId, sourceEntryIndex }` to the host's `features`. The id is `fea_<n>`, one past the highest existing feature id on any map or entity. `rerollHost` keeps features with `pinned: true`, drops the rest, and rolls the host's source entry's attribute runs again. Child maps and entities stay. A GM edit of a feature value sets `pinned`. Generator dice for that reroll sit on the `rerollHost` event.
- `as ancestor[tag]` walks `parentMapId` for a map with that tag. If none matches, the runner flags `{ code: "attach" }` and places the result loose.
- `ref` stores `{ kind, tags, id }` on `generationRefs`. `id` is null when nothing matches, and that is not a flag. `within` limits `each` and `ref` to the host subtree and to an ancestor that matches the within tags.
- `pick` rolls the named table and generates the chosen entry in place.
- `deferred` appends the run object to `pendingGenerators` and does not roll. M14 fires those markers. The marker is the whole run.
- Depth starts at 0 for the root. A nested call at depth 8 or more rejects `depthLimit` and the command writes nothing (`GENERATOR_DEPTH_LIMIT` is 8).
- Generators write text fields and feature values. There is no model call.

## Engine fit
- Generation runs as **activities and steps** (`rollTable` and `generate`), with all writes through commands and events. Undo, rewind and rebuild-from-log work as they do for combat.
- Hard rule 17 holds: core never handles content by name; generator ids and tags are data. The runner looks ids up in the catalog. It does not branch on an id or a tag.
- The combat base (hooks, step queue) is reused as is. Scheduled-event preconditions are hooks.
- AI calls go through `ModelPort` on local models. Model output enters state only through validated commands.

## Open questions
1. **Tag vocabulary:** declared per world generator (recommended, warn on unknown tags) or free strings?
2. **History tables:** how do they pick dates and participants?
3. **Reroll scope:** what exactly a reroll replaces (the entity, its subtree, its links, its history events).
4. **Competing triggers:** when two triggers fire for the same hook at once, which wins? Recommendation: the first logged event consumes it; the rest do nothing.
5. **Suggest while away:** if a suggest-mode trigger fires when the GM isn't at the console (on clock between sessions), does it wait in the inbox, or block the thing it would fill?

# Milestones

Every milestone ends green on `bun run typecheck && bun run lint && bun test`. CI is manual and runs checks only; the Windows exe is built locally (`bun run build:win`). Unit tests make no network calls.

**Current milestone: M6.**

> **Under redesign:** the M6+ list below is on hold. It will be rewritten after the generator and world design (generators.md) is settled. The non-combat side (world generation, how it works with the AI, the world as a whole) comes first; the combat base (hooks, step queue) stays as is.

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
- M5: one combat (Stand, Drop Prone, recovery checks, frightened, nonlethal, dying/wounded, skelet## Phase 1: GM console, no AI
The human GM runs the game, including combat. The engine owns rules, dice, numbers and state.

| # | Milestone | Done when | Tests |
|---|---|---|---|
| M6 | **Browser smoke of the M5 combat** (GM-run): finish any M4.2 UI the M5 content needs | Two browser tabs on the compiled `gm-engine.exe` play the M5 fight with the same state; every UI action is a command in the log | One two-tab Playwright smoke test of the fight; any missing projection snapshot tests |
| M7 | **GM role:** `Actor` `{kind: "gm"}`, authority `gm`, hard rule 4 (GM has final authority), policy rows for gm / player / ai | The GM can do everything; a player actor can `say` and run its own PC's activities and nothing else (no undo, rewind, override, pin) | Policy matrix test over every command kind × gm / player / ai; existing tests pass with the GM actor |
| M8 | **GM console shell:** Prep / Run modes, world tree, entity editor with pin toggles, combat tracker where the GM drives every creature, log drawer with Debug | The GM builds a map and NPC in Prep, switches to Run, and plays the M5 fight from the console | Playwright smoke moved to the console; projection snapshot tests |
| M9 | **Generator system design** (docs only): settle every topic in `generators.md` | Bradley has reviewed and approved `generators.md`; the build slices below are rewritten from it | None (design review) |
| M10 | **Generators 1, tables and roller** (format from M9): table files, table roll through engine dice, table panel, starter tables | The GM rolls a nested table from the console; the result is a logged roll card | Schema tests; seeded distribution; nesting and conditions; depth limit; rebuild-from-log equality |
| M11 | **Generators 2, NPCs:** NPC recipe → a GM-only entity with a stat block from imported content; regenerate with pins; reveal; full Monster Core ORC import | One click makes a hidden NPC with a level-appropriate stat block; regenerating keeps pinned parts | Recipe → fields snapshot; pin skip on regenerate; core names no recipe or table (scan) |

Phase 1 exit check: the GM preps a map and an NPC, runs the fight from the console, answers a reaction prompt, undoes, rewinds, branches (copy the file) and reloads. All through commands, nothing UI-only.

## Phase 2: the assistant (local models only, same commands)
The AI suggests and drafts; the GM decides. AI writes arrive as proposals (ai.md).

| # | Milestone | Done when | Tests |
|---|---|---|---|
| M12 | **Approval queue** (no model yet): `propose`, `acceptProposal`, `rejectProposal`, `assistantNote`, AI suggestions inbox, fake assistant | Fake proposals show in the inbox; edit + accept runs them as the GM with `causedBy` the proposal; reject logs a reason | Dice roll only at accept; stale proposal rejected; undo of an accept removes its tree; AI source may only `propose` / `assistantNote` |
| M13 | **Local text model + fill details:** `ModelPort` over the local text API (contract agreed with LLM Chat Dev Bot), per-kind narrative schemas, `fillDetails` proposals | "Fill details" on a generated NPC proposes a name, persona and description that respect the rolled parts | Out-of-schema path rejected; stat numbers rejected (notes lint); recorded-fixture tests with a fake port |
| M14 | **Image maps v1:** `ImagePort` over the local image API (contract agreed with LLM Chat Dev Bot), asset cache, map = image + grid overlay that the GM aligns, tokens on the overlay, optional blocked squares | The GM generates a map image from a prompt, aligns the grid, places tokens and runs a fight on it; reload shows the same image with no new generation | Cache hit by request hash; replay never calls the port; grid alignment → square math tests |
| M15 | **Generators 3, settlements and quests** (per the M9 design) | Generate a town with NPCs and rumors; turn a rumor into a quest with a level-scaled encounter and rewards | Encounter budget and treasure-by-level tests; refs resolve; snapshot |
| M16 | **Generators 4, regions and worlds, plus map prompts:** region recipe linking factions, settlements and sites; generated sites carry a map prompt the GM can send to `ImagePort` | One region roll produces a browsable map tree; any site can get a map image in one click | Generation depth limits; prompt built from structure only; snapshot |
| M17 | **Assistant at the table:** ask box, rules lookup with citations (GM-only, auto), NPC voice as `say` proposals, session notes, autonomy settings per area, optional tactic suggestion when the GM asks | The GM asks a rules question and gets a cited answer; "voice the innkeeper" proposes a line the GM accepts | Autonomy policy tests; lookup cites a real source; fake-port tests |
| M18 | **NPC memory + recaps** (memory.md) | An NPC voiced two scenes later remembers only what it perceived; the session recap lands in GM notes | Isolation test (NPC B's memory never in NPC A's prompt); rewind deletes derived memories |
| M19 (opt) | **Player view:** `/play` with revealed entities only, own PC card and actions, chat by visibility; no undo | A player on a phone sees only revealed things and acts for their own PC | Visibility leak tests; two-device smoke |

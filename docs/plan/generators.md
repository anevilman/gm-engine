# Generators and world generation (draft design)

**Status: draft to iterate on with Bradley.** Decisions below are agreed unless marked **Open**. Nothing here is built yet. Open questions are collected at the end.

## Goals
- **Hybrid world.** The skeleton of the world is generated up front, so it feels alive without the players. Detail can come later.
- **Never AI alone.** Data-only generator tables give the structure (tags, prompts, optional names and descriptions). The AI fills in details and links things.
- **Local models only**, through `ModelPort` (ai.md).

## The world
- The root is always a **World** entity. Continents, planes and the rest depend on the recipe's generators.
- At creation the world gets primary places, maps, NPCs and factions, plus a **history**, both past and future.
- **Time is tracked in days.** The GM and AI handle finer time (hours, rounds) only when players are present.

## Generators
- A generator is a **table of weighted entries**. Dice-range entries are also allowed, so published d% tables can be copied as they are.
- **A roll picks one entry.** There are no arguments and no conditions. Similar variants are separate generators (`npc.villager`, `npc.villager-coastal`).
- **Data only.** Generators never run code. Every roll goes through the engine's seeded dice, so it's logged and replayable.

## Outputs
- An entry produces **only maps or entities**, the engine's two kinds.
- **A map is a place.** It doesn't need an image to exist. A map has at most one image (ai.md, Image maps).
- Each result has:
  - **name** and **description**. A blank value means the AI writes it in the detail pass.
  - **prompt**: GM-only guidance for the AI. It stays on the map or entity after generation, for rerolls and later AI work.
  - **tags** (below).
  - **run**: sub-generators to run from this result (below).

## Generation tags
- Free keywords assigned at generation on maps and entities (`settlement`, `coastal`, `faction`, `undead-threat`).
- They live in **their own field and namespace**, separate from PF2e traits (`move`, `attack`, ...), so rules hooks never match them.
- Later generators select by tag: `each map[settlement,coastal]`, `ref entity[faction]`.
- Tags are data. Core never branches on a tag (AGENTS.md hard rule 17).
- **Open:** declared vocabulary per recipe vs free strings. Recommendation: declared, with a warning (not an error) on unknown tags.

## Sub-generator run modes
| Mode | Meaning |
|---|---|
| **count** | Run N times, fixed or dice (`1d4+1`) |
| **for each** | Once per map/entity matching tags so far, optionally scoped (`within this region`) |
| **chance** | Run with a % chance |
| **pick** | Roll a table to choose which generator runs |
| **unique** | No repeats, within this run or world-wide |
| **at-most / at-least** | World quotas, enforced by reroll or by forcing |
| **scope / attach** | Child of the current result, `loose` for the AI to place, or attached to a named ancestor by tag |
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

Example:
```yaml
id: settlement.fishing-village
entries:
  - weight: 3
    output: map            # map or entity
    kind: settlement       # engine map kind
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

## Recipes
- The world generator is a **recipe the user chooses** (Classic Fantasy, Dark Fantasy, Magitech, ...). It is not rolled.
- A recipe is an **ordered list of generator steps**, any number and any kind, all data.
- **World size is set explicitly by the recipe** (its counts and quotas). Long local-model runs are accepted.
- The recipe builds a framework, not every NPC: steps can be deferred (see Deferred generation).
- Example order (not hard-coded): landmasses → regions → settlements → sites → factions → NPCs → threats → past history → future history.

## Pipeline
1. **Start.** The user picks a recipe and a seed. The World root is created.
2. **Structure roll** (tables only). Every roll goes through the engine's seeded dice, logged and replayable.
3. **Linking pass** (AI). Places `loose` results and adds relationships: faction territory, NPC homes, rivalries, control. It sees tags, the result's prompt, its ancestors' prompts, and candidate maps/entities found by tag. No names yet; it works from ids, tags and prompts. **It may only link existing things; it never invents entities.**
4. **History** (tables + AI). Roll past history events (fixed) and future plans per faction and threat (scheduled, with preconditions). The AI fills in participants from existing entities.
5. **Detail pass** (AI, top-down). Writes blank names and descriptions from the result's prompt and tags, its ancestors' prompts, its links, and the parent and linked names already written. It may add to a filled-in description but must not contradict it.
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

- **Marking.** Any run entry or recipe step can be marked deferred: `deferred 2d6 npc.villager`.
- **Pending-generator hook.** Instead of rolling, the step attaches a pending-generator hook to the map or entity it would fill. The hook holds the run entry as data.
- **Triggers** use events that are already logged:
  | Trigger | Fires when |
  |---|---|
  | **on enter** | A PC enters the map, or comes within N maps of it |
  | **on first look** | The GM or a player opens or inspects the entity |
  | **on clock** | A day passes, or a history event fires there |
  | **manual** | The GM clicks generate in Prep or Run |
- **Autonomy per trigger:** auto / suggest / off. Set per recipe, adjustable by the GM. Fully automated means auto everywhere. Suggest puts the run in the GM's inbox for approval.
- **Same pipeline, scoped.** A triggered run does the structure roll, linking and details for that subtree only, with ancestor prompts and the existing world as context.
- **Runs once.** The hook is consumed when it fires, so it never generates twice. Seeded dice make replay reproduce the result.
- **GM control.** The GM can fire a hook early, reroll the result, edit it, or cancel the hook. Hand-written content in that spot is kept as pinned.
- **Rule 17.** Pending generators are data hooks. Core doesn't know generator names.

## Engine fit
- Generation runs as **activities and steps** (`rollTable` and the others), with all writes through commands and events. Undo, rewind and rebuild-from-log work as they do for combat.
- Hard rule 17 holds: core never handles content by name; generator ids, recipe ids and tags are data.
- The combat base (hooks, step queue) is reused as is. Scheduled-event preconditions are hooks.
- AI calls go through `ModelPort` on local models. Model output enters state only through validated commands.

## Open questions
1. **Tag vocabulary:** declared per recipe (recommended, warn on unknown tags) or free strings?
2. **Prompt chains:** where is the ancestor prompt chain cut off (depth, token budget, or by map kind)?
3. **History tables:** how do they pick dates and participants?
4. **Linking log:** how are the linking pass's choices logged, and how do they become editable links in Prep?
5. **Quotas:** what happens when rolls can't satisfy an at-least / at-most quota (reroll limit, force, or flag to the GM)?
6. **Reroll scope:** what exactly a reroll replaces (the entity, its subtree, its links, its history events).
7. **Recipe composition:** can recipes share steps (includes, or a base recipe plus additions)?
8. **Proximity N:** how many maps away "on enter" fires (a fixed number, per map kind, or set per hook).
9. **Nested deferral:** can a deferred run defer further? Recommendation: yes, with a depth limit.
10. **Competing triggers:** when two triggers fire for the same hook at once, which wins? Recommendation: the first logged event consumes it; the rest do nothing.
11. **Suggest while away:** if a suggest-mode trigger fires when the GM isn't at the console (on clock between sessions), does it wait in the inbox, or block the thing it would fill?

# Generator system (design stub, M9)

**Status: not designed yet.** M9 settles this file with Bradley before any generator code is built. Everything under "Starting sketch" is a draft to argue with, not a decision.

## Goal
Random tables lay out the structure of worlds, regions, settlements, maps, quests and NPCs. The engine rolls them with its own dice (seeded, logged, replayable). The local model then fills in narrative details inside that structure, as proposals the GM accepts (ai.md).

## Fixed constraints
- Rolls go through the engine dice and `WorldState.rng`; faces are stored, replay never re-rolls.
- Tables and recipes are data. No code or evaluated expressions in content (AGENTS.md hard rule 5). Core never branches on a table or recipe id (hard rule 17).
- Generation runs as an activity built from steps; a new step type needs two real uses.
- Generated mechanics (stat blocks, treasure, encounter budget) come from imported ORC content and GM Core tables, never from the model.
- The AI writes only narrative fields, validated by a schema; it never picks a table result.
- Generated entities start GM-only and are shown to players with `reveal`.
- Every generator control posts a command.

## Topics M9 must settle
1. **Table format:** ranges vs weights, dice expressions, nested and recursive table refs, counts and unique picks, conditional rows, tags, depth limit.
2. **Composition and recipes:** how tables combine into an entity, how one recipe calls another (a settlement calls the NPC recipe), and how recipe slots map onto `fields` and `notes`.
3. **Context and tags:** what the generation context holds (party level, region, terrain, settlement size, parent ids), how tags accumulate and how rows match them.
4. **Structure vs detail split:** which parts are rolled and fixed, which are written by the model, and which by the GM.
5. **AI fill schemas:** per-kind narrative fields, length caps, the numbers lint, and how contradictions with rolled parts are caught.
6. **Pins and regenerate:** per-slot regenerate, how pins protect slots and fields, and what happens to prose that depended on a rerolled slot.
7. **Licensing:** per-table license (ORC-derived, our own, user's own), attribution, the denylist and `check:licensing` coverage, what ships and what stays in the data folder.
8. **Authoring workflow:** where table files live, hand-editing vs an editor UI, validation errors, test seeds, sharing table packs.
9. **Maps:** how generated sites become image-generation prompts (ImagePort) and grid overlays; no procedural grid layout as the main path.
10. **Entity kinds:** worlds, regions, settlements, maps, quests and NPCs, each with its slots, its links to other kinds, and where it sits in the map tree.

## Starting sketch (draft)
- **Table file** (`content/tables/<pack>/<id>.table.json`, zod-validated):
  ```json
  { "id": "npc-motive", "license": "own", "source": {}, "roll": "1d20",
    "rows": [
      { "range": [1, 4], "text": "revenge", "tags": ["dark"] },
      { "range": [5, 8], "set": { "motive": "greed" }, "then": [{ "table": "npc-secret", "count": "1d2", "unique": true }] },
      { "weight": 3, "when": { "tags": { "has": "urban" } }, "table": "guild-motives" },
      { "range": [19, 20], "reroll": 2, "unique": true } ] }
  ```
  `when` reuses the tolerant hook matcher against the context; rows that don't match are dropped before the roll. Recursion stops at the existing `depthLimit`.
- **Generator activity:** `generate {recipe, context, at?}` runs `rollTable` steps, then an assemble step that maps slots onto entity fields, then `spawnEntity` with `visibility: "gm"`. Each roll is a roll card.
- **Regenerate and pins:** generated entities keep `fields.gen = {recipe, slotSeqs}`. `regenerate {entity, slots?}` rolls the chosen slots again as a new event; pinned slots and fields are skipped with the usual skip-and-note. Prose tied to a rerolled slot is marked stale.
- **Fill details:** `fillDetails {entity, values}` exists only inside a proposal (or auto). Each kind has a narrative schema (`name`, `notes.public`, `notes.gm`, `notes.persona`, `rumors[]`, `readAloud`). If the model dislikes the structure it may propose `regenerate` on a slot; it can't write the slot.
- **Kinds:**
  - Region / world: terrain, climate, factions with goals and relations, settlement count by size, sites, threats.
  - Settlement: size, government, notable locations (child site maps), NPCs (the NPC recipe), rumors that seed quest hooks.
  - Maps: site type and room list feed an image prompt; the GM aligns a grid overlay on the image (ai.md, Image maps).
  - Quest: hook, patron, objective, location, complications; the encounter is built from the GM Core XP budget for party level and threat with creatures from imported content; rewards from the treasure-by-level table.
  - NPC: ancestry, role, motive, secret, quirk; role and level pick a stat block from imported content (`templateRef`).
- **Licensing:** `license: "ORC" | "own" | "user"` on every table. ORC-derived mechanical tables ship under `LICENSE-CONTENT`; our setting names are Reserved Material; user tables never ship.
- **Content gap:** only two creatures are imported; NPC and quest generation need the full Monster Core import (M11).

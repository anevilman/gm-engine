# Content

## Source: Foundry PF2e system data (ORC documents only)
- One JSON file per document under `packs/pf2e/<pack>/`: `{_id, name, type, img, system, items[]}`.
- **NPCs:** stats in `system.attributes` (AC, HP, speed, IWR; `weaknesses` may be `null`), `system.saves`, `system.perception`, `system.skills`, `system.traits.size.value` (`sm|med|…`), `system.details.level`. Attacks are embedded `melee` items (ranged too) with `bonus.value`, `damageRolls{damage:"1d6+2", damageType}` (modifier included), `traits.value` (`agile`, `deadly-d10`, `reach-10`), `range.increment`.
- **Conditions** (43): `isValued` plus rule elements (frightened = status −N to all; off-guard = −2 circumstance AC; prone = −2 attack and off-guard). Decrement and expiry live in Foundry's code, not data; we express them as timing hooks.
- **Actions and monster abilities** are prose HTML with enrichers (`@UUID`, `@Damage`, `@Check`, `@Localize` → `static/lang/en.json`), not executable. Supported ones are written as activities over built-in steps (or generated, below).
- **License tag:** `system.details.publication.license` (actors) / `system.publication.license` (items). Monster Core 492/492 ORC; conditions 43/43 ORC; actions 491 ORC / 92 OGL; classes 28/1; ancestries 34/17; ability glossary 47/8. Legacy bestiaries are OGL. The Foundry system code is Apache-2.0.
- Research clone: `/workspace/gm-engine-logs/pf2e-gm-archive-2026-11-02/research/foundry-pf2e` @ `be4ab21`. Never committed.

## ORC import (M4)
The importer (`packages/content`) applies the licensing gates (overview.md: ORC + remaster only, Reserved Material strip, denylist) and loads versioned rows into `templates` with `source: {pack, foundryId, foundryCommit, license: "ORC"}`. Generated JSON is committed with the Foundry commit hash. The import report lists skipped OGL docs and unmapped rule elements. Re-import adds template versions without touching instances; `spawnEntity {templateId}` records the version.
- **Shipped content:** goblin warrior and skeleton guard (Monster Core, importer output in `templates.json`) plus a hand-authored level-1 fighter in `packages/content/data/hand-authored.json`. `shippedTemplates()` concatenates both files. The fighter's `data.entityKind: "pc"` becomes entity kind `pc` and is not copied into `fields`. `fields.shield` is a copied field. Imported `system.attributes` immunities, resistances, and weaknesses become one unlimited `eff_iwr` effect whose hooks are `iwr` entries (immunities, then weaknesses, then resistances). Empty lists omit the effect. A non-empty `exceptions` array is stored on the hook. `Immunity`, `Weakness`, and `Resistance` rule elements are the same hook kind, one effect each. Condition-named immunities (death effects, disease, paralyzed, poison, unconscious, bleed on the skeleton guard) are immunity hooks. They change a damage instance only when the damage type matches. Void Healing on the skeleton is unmapped and is not a generated activity.
- **Generated code:** the importer also writes first-class `*.activity.ts` / `*.step.ts` into `content/generated/` (marked generated, never hand-edited), discovered by `gen:registry`.
- **No overrides.** Any duplicate kind, generated or hand-written, fails the build. Wrong imported content is fixed in the importer and regenerated; a generated file is never shadowed by a hand-written one.

## Rule-element mapping
Foundry content items carry tagged data objects ("rule elements"), e.g. `{ key: "FlatModifier", selector: "ac", type: "status", value: 1 }`. They are data, so the importer maps them:
- `FlatModifier` → `modifier` hook (selector and type mapped; a value referring to the item's own value, as with frightened, becomes `$value` / `-$value` / `{attr}`).
- `Immunity` / `Weakness` / `Resistance` → an `iwr` hook (`immunity` omits `value`; weakness and resistance store `value`; `exceptions` are kept).
- Everything else, and anything with unsupported Foundry predicates or formulas, is **flagged in the import report**; the effect falls back to a decision pause or hand-written hooks.

Implement only the kinds our ORC content uses.

## Attributes, not conditions
There is no condition concept: no condition catalog, no `ConditionSlug`, no `kind: "condition"` effect, no `rules/conditions.ts`. A "condition" (frightened 2, off-guard, prone, dying, wounded, unconscious, dead, doomed, …) is an **attribute** plus **hooks**.
- **Attribute:** a value at `fields.attributes.<slug>`, a number for valued ones (`frightened: 2`, `dying: 1`) or `true` for flags (`unconscious: true`). Written only by the `setAttribute` / `adjustAttribute` steps (and `die`, `knockOut`, `startDying`), so it is logged, undoable and pinnable, with engine-set skip-and-note.
- **Hooks:** behaviour comes from hooks that read the attribute (`when: { attr: … }` predicate, `{attr: <slug>}` placeholder), carried by an ordinary rules effect, normally on the World map with reach `map`.
  - Frightened (`frightened.rules.ts`): a `modifier` hook, status −`{attr: frightened}` to `all-checks` and `all-dcs` when `frightened > 0`, plus a `timing` hook on `turnEnd` running `adjustAttribute(self, "frightened", -1)`. A value that lands on 0 is deleted. An override that removes the attribute first makes the hook no-op. `all-checks` does not include a flat check.
  - Nonlethal (`nonlethal.rules.ts`): circumstance −2 to the attack roll when the Strike param `nonlethal` is true and the weapon lacks the nonlethal trait.
  - Unconscious: modifier hooks for its blinded / off-guard implications, plus `tag` hooks `no-perception`, `cannot-act`, and `out-of-encounter`. Prone's off-guard and −2 attack are the same kind of modifier; dropping prone does not write an `off-guard` attribute. Dead contributes those three tags and also `no-occupancy` and `out-of-turn-order`. An unconscious creature still occupies a square and stays in the turn order. The tags are derived by `hasTag` from the hooks; they are not a second stored flag. Knock out and the dying line are the `line` param on those steps (`{name}`, `{value}`), copied onto the event as `text`.

## Core rules content
- The engine-needed attributes (`dying`, `wounded`, `doomed`, `unconscious` with its implications, `dead`, `off-guard`, `prone`, `frightened`, nonlethal Strike, encounter end, and shield broken / destroyed) are ordinary content files in shipped core content: `packages/core/src/rules/core/<slug>.rules.ts` (data: attribute slug + hooks). They are loaded onto the World at campaign creation, so each campaign can inspect, pin or replace them. Clumsy, enfeebled and the rest of the condition list arrive the same way when imported. Shield Block itself is a feat effect on the creature (`shield-block`), not a World rule. The World `shield-condition` rule only sets `shield-broken` and `shield-destroyed` after `applyShieldBlock`. The level-1 fighter template carries that feat and a steel shield (`hardness` 5, `bt` 10, HP 20).
- **Consequences are World `after` hooks** (one effect hook each, so a campaign can pin, disable or replace one; removing the death hook stops the death):
  - On `applyDamage`, at 0 HP: nonlethal damage (PC or NPC, and not already dying) → `knockOut`; a PC's lethal damage → `startDying` at dying 1, or 2 when the hit was a critical success, plus the creature's current wounded value (wounded itself does not increase on gaining dying); any other creature → `die`. Damage while already dying, including nonlethal, increases dying. Only damage that actually reduced HP counts, or at least 1 damage to a creature already at 0; damage reduced to 0 by resistance does not.
  - On `setAttribute` / `adjustAttribute` of `dying` / `dead`: dying ≥ 4 − doomed → `die`; `dead` → `leaveInitiative`.
  - On `turnStart`, a dying creature starts the `recovery-check` activity (flat check, DC 10 + dying, no modifiers). Crit success −2, success −1, failure +1, crit failure +2. Dying removed this way also adds 1 wounded and leaves the creature unconscious at 0 HP.
  - On `heal`, if HP is above 0: a dying creature loses dying, loses unconscious, and gains 1 wounded; an unconscious creature who is not dying just loses unconscious. `setField` and `override` do not wake anyone.
  - After `leaveInitiative`, if the leaver is dead and `encounterSides` is at most 1, `setEncounter {clear:true}`. The same clear runs after `knockOut` when the target is unconscious, not dying, and `encounterSides` is at most 1. Dead and unconscious creatures do not count as their side. An unconscious creature stays in the order. No `side` is its own side.
  - When a pin blocks the write, the follow-up is a `stepSkipped` note rather than a `died` event.
- Overrides fire none of these (state.md).

## Fixtures rule
No test content ships. Test spells, test effects (`test-nauseated`, `test-fortune`, `test-react-a`, …) and test activities live only in `packages/core/src/__fixtures__/` (activities.md). No shipped activity, step, hook, effect or content id starts with `test-`.

## Notes and lore
Entity `notes` are free text the engine never reads (state.md). Imported content keeps only mechanical text; flavor and Reserved Material are stripped at import. Rules readings we had to choose are logged in `docs/rules-questions.md`.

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
- **First content:** goblin warrior (Monster Core) and the statuses it needs as attributes + hooks. Kobold warrior, skeleton guard and one hand-authored L1 fighter come later.
- **Generated code:** the importer also writes first-class `*.activity.ts` / `*.step.ts` into `content/generated/` (marked generated, never hand-edited), discovered by `gen:registry`.
- **No overrides.** Any duplicate kind, generated or hand-written, fails the build. Wrong imported content is fixed in the importer and regenerated; a generated file is never shadowed by a hand-written one.

## Rule-element mapping
Foundry content items carry tagged data objects ("rule elements"), e.g. `{ key: "FlatModifier", selector: "ac", type: "status", value: 1 }`. They are data, so the importer maps them:
- `FlatModifier` → `modifier` hook (selector and type mapped; a value referring to the item's own value, as with frightened, becomes `$value` / `-$value` / `{attr}`).
- `Immunity` / `Weakness` / `Resistance` → `before` hook with `op: "iwr"`.
- Everything else, and anything with unsupported Foundry predicates or formulas, is **flagged in the import report**; the effect falls back to a decision pause or hand-written hooks.

Implement only the kinds our ORC content uses.

## Attributes, not conditions
There is no condition concept: no condition catalog, no `ConditionSlug`, no `kind: "condition"` effect, no `rules/conditions.ts`. A "condition" (frightened 2, off-guard, prone, dying, wounded, unconscious, dead, doomed, …) is an **attribute** plus **hooks**.
- **Attribute:** a value at `fields.attributes.<slug>`, a number for valued ones (`frightened: 2`, `dying: 1`) or `true` for flags (`unconscious: true`). Written only by the `setAttribute` / `adjustAttribute` steps (and `die`, `knockOut`, `startDying`), so it is logged, undoable and pinnable, with engine-set skip-and-note.
- **Hooks:** behaviour comes from hooks that read the attribute (`when: { attr: … }` predicate, `{attr: <slug>}` placeholder), carried by an ordinary rules effect, normally on the World map with reach `map`.
  - Frightened: a `modifier` hook, status −`{attr: frightened}` to all checks and DCs when `frightened > 0`, plus a `timing` hook on `turnEnd` running `adjustAttribute(self, "frightened", -1)`.
  - Unconscious: modifier hooks for its blinded / off-guard implications.

## Core rules content
- The engine-needed attributes (`dying`, `wounded`, `doomed`, `unconscious` with its implications, `dead`, `off-guard`, `prone`, and anything Strike / Shield Block need) are ordinary content files in shipped core content: `packages/core/src/rules/core/<slug>.rules.ts` (data: attribute slug + hooks). They are loaded onto the World at campaign creation, so each campaign can inspect, pin or replace them. The rest (frightened's full selector list, clumsy, enfeebled, …) arrive the same way via the M4 import.
- **Consequences are World `after` hooks** (one effect hook each, so a campaign can pin, disable or replace one; removing the death hook stops the death):
  - On `applyDamage`, at 0 HP: a creature without PC rules → `die`; with `nonlethal` → `knockOut`; a PC → `startDying` at dying 1 (2 on a crit) plus wounded. Only damage that actually reduced HP counts, or at least 1 damage to a creature already at 0; damage reduced to 0 by resistance does not.
  - On `setAttribute` / `adjustAttribute` of `dying` / `dead`: dying ≥ 4 − doomed → `die`; `dead` → `leaveInitiative`.
  - When a pin blocks the write, the follow-up is a `stepSkipped` note rather than a `died` event.
- Overrides fire none of these (state.md).

## Fixtures rule
No test content ships. Test spells, test effects (`test-nauseated`, `test-fortune`, `test-react-a`, …) and test activities live only in `packages/core/src/__fixtures__/` (activities.md). No shipped activity, step, hook, effect or content id starts with `test-`.

## Notes and lore
Entity `notes` are free text the engine never reads (state.md). Imported content keeps only mechanical text; flavor and Reserved Material are stripped at import. Rules readings we had to choose are logged in `docs/rules-questions.md`.

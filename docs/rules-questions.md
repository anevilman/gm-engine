# Rules questions

Ambiguous Remaster readings. We pick a Player Core / GM Core interpretation, cite it, and keep the engine consistent. Page numbers follow the 2023 Player Core print.

## Untyped bonus stacking

Player Core, **Bonuses and Penalties**: you apply only the highest bonus of a given type and the worst penalty of a given type. “Untyped bonuses and penalties always stack.” Untyped bonuses are rare in the Remaster. Foundry PF2e stacks untyped bonuses the same way it stacks untyped penalties. We follow that reading: untyped bonuses stack, untyped penalties stack.

## Damage at 0 HP

Event-driven death fires when a damage step leaves a creature at 0 HP, including one an override already left at 0. PLAN §14 q7 default (used here, implemented M3): only damage that actually reduced HP, or that hit an entity already at 0 for at least 1. Damage that is fully absorbed by temp HP, or reduced to 0 after other adjustments, does not fire the 0-HP consequence. A pinned HP write is skipped, so HP did not drop and the consequence does not fire. When a pin blocks adding `dead`, the follow-up is `stepSkipped` rather than a `died` event.

## Crit doubling

Player Core, **Strike** / critical hits: on a critical success you double the damage. Remaster wording is roll the damage once, then double the result (not roll twice). `rollDice(..., { double: true })` multiplies the total after faces and constants are summed. Faces in the `RollRecord` stay the raw rolls.

## Proficiency as a typed modifier

Player Core treats proficiency as part of the statistic, not a stacking bonus on top of it. Base numbers in `fields` (AC, Perception, saves, skills, strike attack bonuses) already include proficiency. `ModifierType` still has `"proficiency"` so an *effect* that adds a proficiency bonus or penalty stacks like other typed modifiers: only the highest bonus and worst penalty of that type apply. It does not replace the proficiency already baked into the base stat.

## Shield Block / Raise a Shield

Player Core, **Raise a Shield** / **Shield Block**: raising the shield is one action and lasts until the start of your next turn. Shield Block is a reaction: you reduce the triggering physical damage by the shield's Hardness; you and the shield each take the remaining damage. We store hardness on `fields.shield.hardness` and copy it onto the `raise-a-shield` effect as `$value`. Using the reaction spends the creature's reaction, writes shield HP via `applyDamage` with `path: fields.shield.hp` (floor 0, note "shield destroyed" at 0; no broken-condition rules), then removes the effect (shield lowered). No further shield rules (Destroyed, the Shield Block feat's extra bits).

## Raise-a-shield duration

`untilTurnStart` of the bearer. `startTurn {actor}` expires those effects (and ticks `rounds…turnStart` of that actor). Other durations stay stored-not-ticked until a matching `startTurn`/`endTurn`.

## Interim action economy

Until M5's encounter turn, creatures may have `fields.actions: { left, reaction }`. Absent means `{ left: 3, reaction: true }`. `spendActions` with fewer than n left rejects the whole command `noActions`. Hard invariant: `left` in 0..3. M5 will move this onto the encounter turn.

## Reaction availability outside encounters

A reaction hook is offered only when `fields.actions.reaction` is true (default true). There is no encounter yet, so this is the same pool `startTurn` resets.

## Spell attack and spell DC fields

`fields.spellcasting: { attack, dc }`. Stats: `spell-attack` (base = attack, selectors `attack-roll` and `all-checks`) and `dc:spell` (base = the stored DC, selector `all-dcs`; we do not add 10). `$casterSpellDC` resolves to `effective(actor, "dc:spell")`.

## Physical damage group

For IWR and `HookWhen.damageType`, `"physical"` matches bludgeoning, piercing, and slashing. Exact type match otherwise. Fancy IWR (exceptions, nonlethal-only, etc.) is out.

## Fortune and misfortune

Player Core, **Fortune and Misfortune**: if both apply to the same roll they cancel and you roll once. Several fortune effects still roll only twice (keep higher). Several misfortune: roll twice, keep lower. Faces in the `RollRecord` are both rolls when rolled twice; the kept face is used for the total and for nat 20/1.

## Undo during a pause

Implemented PLAN §14 Q5 default: undo rewinds to just before `pending.rootSeq`, deleting everything after, including chat and overrides made during the pause.

## Who decides

Implemented PLAN §14 Q6 default: any player may answer any decision in Phase 1. AI may answer when `decider` is `gm` or a gm-controlled entity. `cancelAction` is player-only.

## test-nauseated

ORC-safe hand-written M3 fixture (`kind: "other"`), not a Paizo condition. Valued: status −$value to all checks and all DCs. Prefixed `test-`.

## Override of queue actions

`castSpell`, `raiseShield`, `damage`, `startTurn`, `endTurn`, `resolveDecision`, and `cancelAction` are not overridable. Use `setField` / `addEffect` as an override to change numbers without firing steps.

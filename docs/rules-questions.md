# Rules questions

Ambiguous Remaster readings. We pick a Player Core / GM Core interpretation, cite it, and keep the engine consistent. Page numbers follow the 2023 Player Core print.

## Untyped bonus stacking

Player Core, **Bonuses and Penalties**: you apply only the highest bonus of a given type and the worst penalty of a given type. “Untyped bonuses and penalties always stack.” Untyped bonuses are rare in the Remaster. Foundry PF2e stacks untyped bonuses the same way it stacks untyped penalties. We follow that reading: untyped bonuses stack, untyped penalties stack.

## Damage at 0 HP

Event-driven death fires when a damage step leaves a creature at 0 HP, including one an override already left at 0. PLAN §14 q7 default (used here): only damage that actually reduced HP, or that hit an entity already at 0 for at least 1. Damage that is fully absorbed by temp HP, or reduced to 0 after other adjustments, does not fire the 0-HP consequence. A pinned HP write is skipped, so HP did not drop and the consequence does not fire.

## Crit doubling

Player Core, **Strike** / critical hits: on a critical success you double the damage. Remaster wording is roll the damage once, then double the result (not roll twice). `rollDice(..., { double: true })` multiplies the total after faces and constants are summed. Faces in the `RollRecord` stay the raw rolls.

## Proficiency as a typed modifier

Player Core treats proficiency as part of the statistic, not a stacking bonus on top of it. Base numbers in `fields` (AC, Perception, saves, skills, strike attack bonuses) already include proficiency. `ModifierType` still has `"proficiency"` so an *effect* that adds a proficiency bonus or penalty stacks like other typed modifiers: only the highest bonus and worst penalty of that type apply. It does not replace the proficiency already baked into the base stat.

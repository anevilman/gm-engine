# Rules questions

Ambiguous Remaster readings. We pick a Player Core / GM Core interpretation, cite it, and keep the engine consistent. Page numbers follow the 2023 Player Core print.

## Untyped bonus stacking

Player Core, **Bonuses and Penalties**: you apply only the highest bonus of a given type and the worst penalty of a given type. “Untyped bonuses and penalties always stack.” Untyped bonuses are rare in the Remaster. Foundry PF2e stacks untyped bonuses the same way it stacks untyped penalties. We follow that reading: untyped bonuses stack, untyped penalties stack.

## Damage at 0 HP

Event-driven death fires when a damage step leaves a creature at 0 HP, including one an override already left at 0. docs/plan/questions.md Q7 default (used here, implemented M3): only damage that actually reduced HP, or that hit an entity already at 0 for at least 1. Damage that is fully absorbed by temp HP, or reduced to 0 after other adjustments, does not fire the 0-HP consequence. A pinned HP write is skipped, so HP did not drop and the consequence does not fire. When a pin blocks adding `dead`, the follow-up is `stepSkipped` rather than a `died` event.

## Crit doubling

Player Core, **Strike** / critical hits: on a critical success you double the damage. Remaster wording is roll the damage once, then double the result (not roll twice). `rollDice(..., { double: true })` multiplies the total after faces and constants are summed. Faces in the `RollRecord` stay the raw rolls.

## Proficiency as a typed modifier

Player Core treats proficiency as part of the statistic, not a stacking bonus on top of it. Base numbers in `fields` (AC, Perception, saves, skills, strike attack bonuses) already include proficiency. `ModifierType` still has `"proficiency"` so an *effect* that adds a proficiency bonus or penalty stacks like other typed modifiers: only the highest bonus and worst penalty of that type apply. It does not replace the proficiency already baked into the base stat.

## Shield Block / Raise a Shield

Player Core **Raise a Shield** (p. 419): one action while you are wielding a shield. You gain a +2 circumstance bonus to AC until the start of your next turn. Remaster does not lower the shield when you Shield Block. The `raise-a-shield` effect is that bonus and the raised mark. It carries no reaction.

Player Core **Shield Block** (p. 262): a reaction feat. Fighters have it at 1st level, so the hand-authored fighter carries a `shield-block` feat effect. The trigger is physical damage (bludgeoning, piercing, or slashing) from an attack while your shield is raised. The reaction spends your reaction and sets `shieldBlock` on the activity that rolled the damage. It does not remove Raise a Shield. One reaction per round is what stops a second block.

Player Core **Shields** (p. 274) and **Item Damage** (p. 269): Hardness reduces the damage, then you and the shield each take what remains. Hardness is not applied a second time to the shield's share. A shield is broken when its HP is at or below its Broken Threshold, and broken items are unusable. At 0 HP the shield is destroyed. A broken or destroyed shield grants no AC bonus, cannot Shield Block, and Raise a Shield is illegal. A common table note that a broken shield can still be raised for +2 is not used. A shield with no Broken Threshold is not broken by the threshold check; 0 HP still destroys it. The steel shield on the fighter is Hardness 5, HP 20, BT 10.

Order inside `resolve-damage`, for one damage instance: immunity, then weakness, then shield hardness, then resistance, then HP. Immunity means you would not take the damage, so the shield does not interpose and the hardness pool is not spent (the reaction can still have been spent on the `rollDamage`, because the type was already physical). Weakness increases the damage you would take before the shield interposes (Player Core: weakness applies to the damage you take). The remainder after hardness is what meets your resistance, and what the shield's HP loses. Shield HP never goes through the creature's immunity, weakness, or resistance.

Several damage instances on one attack share one hardness pool, in the order the Strike rolls them. The first instance that actually blocks stores the remaining pool on the parent activity. An immune instance does not spend it. The `shieldBlocked` event names the shield, its hardness, the amount absorbed, and the damage dealt to the shield.

Usable means HP above 0, HP above BT when BT is a number, and neither `shield-broken` nor `shield-destroyed` is set. Those checks are hook `when` fields (`gt`, `gtPath`, `present`) plus the Raise a Shield requirements, not a core branch. A missing BT makes the `gtPath` clause pass and the world's `ltePath` clause fail. The World `shield-condition` rule sets the attributes after `applyShieldBlock` when the step marked `blocked`. Repair does not clear them yet. `bt` and `name` are optional shield fields.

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

Implemented docs/plan/questions.md Q5 default: undo rewinds to just before `pending.rootSeq`, deleting everything after, including chat and overrides made during the pause.

## Who decides

Implemented docs/plan/questions.md Q6 default: any player may answer any decision in Phase 1. AI may answer when `decider` is `gm` or a gm-controlled entity. `cancelAction` is player-only.

## test-nauseated

ORC-safe hand-written M3 fixture (`kind: "other"`), not a Paizo condition. Valued: status −$value to all checks and all DCs. Prefixed `test-`.

## Override of queue actions

`castSpell`, `raiseShield`, `damage`, `startTurn`, `endTurn`, `resolveDecision`, and `cancelAction` are not overridable. Use `setField` / `addEffect` as an override to change numbers without firing steps.

## Hook reach (M3.1)

These are judgment calls for the scope walk. docs/plan/hooks.md is the spec that code follows.

- **`carrier` excludes the bearer.** `reach: "carrier"` applies to whoever carries the item, at any depth ≤ `MAX_CARRY_DEPTH` (4), and not to the item itself. A sword that should also affect itself gets a second hook with `reach: "self"` (or no `reach`). One hook meaning both would hide which bearer a breakdown is talking about.
- **Aura has no radius yet.** `reach: "aura"` means the same resolved map as the bearer, including the bearer and things carried on that map. Distance is future work. Coordinates stay optional and are not read.
- **Map reach on a map includes descendants.** An effect on Hall applies to entities on Hall and on maps parented under Hall, directly or further down. A World effect applies to every entity that resolves to a map. An entity on a sibling map is unaffected by the other sibling. An entity bearer with `reach: "map"` covers only that entity's own resolved map, not child maps.
- **Timing pushes stay on the actor.** `turnStart` / `turnEnd` steps still come only from the actor's own effects. Walking item and map hooks there would fire them as if they were the creature's turn, which changes M3. Expiry (`untilTurnStart`, `untilTurnEnd`, `rounds`) does scan every entity and every map, and still matches `duration.of`.
- **Reactions on items and maps no-op.** A reaction is still offered only for a creature with `fields.actions.reaction`. A sword does not spend the wielder's reaction. Shield Block is the bearer's feat reaction. A carried sword can still `reduceDamage` with `reach: "carrier"`.
- **Slash names.** `/effect` and `/uneffect` resolve an entity or a map by exact id, then by a unique case-insensitive name. An id that is both an entity and a map is ambiguous. If any entity name matches and any map name matches, the token is ambiguous; maps are not preferred. Other slash verbs stay entity-only and still say `unknown entity`.
- **Breakdown labels.** The creature's own `self` effects (absent reach counts as `self`) keep `effectLabel` (`frightened 2`) and omit `source`. Other bearers use `"<slug> (item <name>)"`, `"(feature …)"`, `"(creature …)"`, `"(map <name>)"`, or `"(aura <name>)"`. `source.kind` is `item`, `feature`, `creature`, `map`, or `aura`. Own effects are walked first, so a tie still keeps the M3 winner.
- **Placeholders are one file per name.** `$value`, `-$value`, `$casterSpellDC`, `$self`, `$target`, `$actor`, `$remaining`, and `$damageType` each have a `*.placeholder.ts` and are discovered like steps. The catalog was small enough that a file per name stayed obvious. `$value` and `-$value` read `effect.value`, or 0 when the effect has none, including when the bearer is an item or a map. `$self` is the bearer id. When the bearer is a map, that id is the map id.
- **Walk order.** Breadth-first. Children at each depth are sorted by entity id (`<`). Depth counts the carried entity: a ring in a backpack on a creature is depth 2. Depth 4 is included; depth 5 is not. The walk starts at an entity. Map bearers appear in steps 4 and 5 of that walk, not as their own roots. A carried entity with no map of its own uses `resolveMapId` up the carrier chain. If that finds no map, map-mates and parent maps are skipped.
- **Dedupe.** The key is bearer kind, bearer id, effect id, and hook index. The first occurrence wins. `when.self` compares the involved entity (`appliesTo`), not the bearer. For `reach: "self"` those are the same, so older hooks do not move.
- **Content catalogs stay in one file.** `conditions.ts` and `test-content.ts` were not split into `*.content.ts`. They are a closed record and step-queue builders. Splitting them would churn imports and would not change how rules are discovered.
- **Schema v4.** `maps.effects` is added with `ALTER TABLE … ADD COLUMN effects TEXT NOT NULL DEFAULT '[]'`, then `schema_version` becomes 4, inside the existing migration transaction. v1, v2, and v3 files open with every row kept. New maps and new items store `effects: []` because the zod default fills it. Two store tests that asserted `schema_version === 3` after a full migration now expect 4. Event shapes for existing commands are unchanged.

## M3.2 activities

- **`startActivity` payload uses `activity`, not a second `kind`.** The command discriminated union already uses `kind: "startActivity"`. Slash `/activity strike …` maps to `{ kind: "startActivity", activity: "strike", actor, targets }`.
- **`check` as a stored-hook alias.** Hooks that still say `on: "check"` match both `attackRoll` and `savingThrow`. New content names the real step kind. Fortune/misfortune fixtures ship with both hooks.
- **`attackRoll` and `savingThrow` replace `check`.** Two uses each: strike / power-attack / venom-bolt for attack rolls; venom-bolt and `basicSave` for saves.
- **`adjustActivity`** writes activity fields from data-only hook offers. Uses: Shield Block (set `shieldBlock` on the rolling activity), reaction downgrade/retarget/cancel fixtures, child→parent writes.
- **`startActivity` as a step** starts a child. Uses: the `test-spawn-child` reaction fixture, and the child's own start from that offer. AoO content is M5.
- **`$activity` / `$parent` placeholders** resolve to the current / parent activity entity id. Uses: Shield Block and child writes.
- **Power Attack** is two actions, a melee Strike with one extra weapon damage die (Remaster Player Core, Power Attack). MAP applies as of M4.
- **Strike attack stat** is `attack:<strikeId>` from the actor's first strike, copied onto the activity at start. Base 0 `attack-roll` is only the fallback.
- **Shield Block** is the feat reaction on `rollDamage` (after the roll, before HP). On use it spends the reaction and sets `shieldBlock` on that activity. `resolve-damage` applies hardness in `applyShieldBlock`. `/damage` rolls on its command activity, so the same reaction can pause there. The creature's remainder is the post-hardness amount, then resistance, then HP. The shield's HP is a field write.
- **Free activities** (`test-damage`, `test-ruling`, `engine-steps`) skip the "actor can act" check. `/damage` can hit an unconscious creature.
- **`engine-steps`** is the internal activity for `addEffect` / `removeEffect` / turn timing queues.
- **Schema v5** bumps the version with no new columns. A legacy M3 `pending` (`{rootSeq, actor, queue, stepsRun}`) is cancelled on open with an engine event whose payload note is "legacy pending action cancelled by M3.2 migration". `normalizeState` also treats that shape as idle so fold of old snapshots works.
- **Queue shape:** `{ queue: [{activityId, step, depth, id}], paused?: {activityId, stepId, decision}, resolvedStepIds?, answeredStepIds?, consumedReactionEffects?, reactionOrder? }`. `null` when idle. Reactions fire after the handler; `resolvedStepIds` means the handler already ran so resume does not re-roll.
- **Between-steps persist** is not reachable: one command runs the queue until empty or paused. Restart tests cover a decision pause.

## M3.3

- **Core rules path.** Engine-needed World hooks live in `packages/core/src/rules/core/<slug>.rules.ts` so `initialWorldState` can load them without a core→content import cycle. M4 can re-export the same files.
- **`{attr}` modifiers.** `{ attr: slug, neg?: true }` resolves to the creature's attribute number, negated when `neg` is true (frightened's −N).
- **World timing `$self`.** Timing hooks on a map bearer resolve `$self` to the involved creature (`appliesTo`), so frightened's decrement adjusts the actor, not World.
- **die / knockOut / startDying** are tolerant: all three after-hooks fire on `applyDamage`; two no-op. `die` from `killEntity` (no `applyDamage` output) always writes `dead`. Dying threshold also runs after `startDying` because that step writes attributes directly.
- **New step kinds and two uses:** `setAttribute` (kill/override paths + World/fixture writes), `adjustAttribute` (frightened decrement + dying bumps via hooks), `leaveInitiative` (after `die` and after `setAttribute` of `dead`), `turnStart`/`turnEnd` (start-turn and end-turn activities), `expireEffects` (both turn activities), `resetActions` (start-turn; also the default after a fresh spawn's first start-turn).
- **Schema v6.** No migrations; older files are `unsupportedSchema`.

## Deduped hooks and `when.self`

A `map` or `aura` hook reached from both the actor and the target of one step is applied once (dedupe by bearer, effect id, hook index), at the position of its first occurrence in the walk. `when.self: "actor" | "target"` checks every involved entity that reached it (`appliesToAll`), so the single copy still fires for the target. Not applying it twice follows Player Core's rule that the same effect does not stack with itself.

## M4 goblin warrior

- **Lore.** Flavor (`publicNotes`, item descriptions, blurbs) is not copied onto the template. Mechanical sentences (Scuttle's trigger and effect, Step's and Stride's requirements) are kept. The lore-strip helper still drops those flavor fields for the denylist scan; the importer does not run it on the raw document, because that helper also drops the description that holds the trigger.
- **NPC strike bonus.** Monster Core prints one attack bonus. The goblin's +7 already includes proficiency and finesse, so finesse is stored and not added again (Player Core, Finesse: use Dexterity for the attack). `reload 0` is stored as `reload-0` and still spends the Strike's one action (Player Core, Reload 0).
- **Multiple Attack Penalty.** The attack trait counts Strikes this turn. The second takes −5, the third and later −10; agile is −4 / −8. The penalty is untyped. It resets when `start-turn` runs `resetActions` (Player Core, Multiple Attack Penalty and Agile).
- **Backstabber.** +1 precision damage against an off-guard target. A critical hit doubles that extra precision because precision damage is part of the Strike's damage (Player Core, Critical Hits: double the damage; Precision damage). It is a separate `applyDamage` of type `precision`, so that instance runs `resolve-damage` on its own and immunity to precision still applies. The precision step does not copy the weapon's traits.
- **Deadly.** On a critical hit, add the deadly die after doubling, same damage type, not doubled (Player Core, Deadly). It is folded into the weapon `applyDamage` so one IWR pile sees it.
- **Range.** Each range increment after the first is an untyped −2 penalty (Player Core, Range; Foundry PF2e `calculateRangePenalty` uses `type: "untyped"`). An attack beyond the sixth increment is illegal. Distance uses 5-foot squares and the alternating diagonal: the first diagonal is 5 feet, the second 10, then 5, then 10 (GM Core, Grid movement). Melee reach for this goblin is 5 feet, including one diagonal. Geometry applies only when both creatures are on the same gridded map. The penalty is a World-root modifier hook on `attackRoll`; beyond-max-range stays in strike legality.
- **Arrows.** Each Shortbow Strike spends one arrow, hit or miss (Player Core, Ammunition). With none left the Strike is illegal. The decrement is a `spendAmmo` step on the strike activity after the attack roll.
- **Stride and Step.** Stride moves up to Speed. Step moves 5 feet and needs Speed at least 10 (Player Core, Stride and Step). Both use one `move` step. Step's step does not carry the `move` trait, so it does not trigger reactions triggered by a move action (Player Core, Step: it doesn't trigger reactions that are triggered by move actions). Goblin Scuttle therefore triggers on Stride and not on Step, and a Scuttle cannot chain. Difficult terrain and moving through an ally's square are not implemented. Occupied squares block the path; dead creatures do not occupy. `goblin-scuttle` uses that shared `move` step rather than a one-off step kind.
- **Goblin Scuttle.** Trigger text: a goblin ally ends a move action adjacent to the goblin; the goblin Steps (Monster Core, Goblin Warrior). An ally is another creature with the same `side` and the goblin trait. No `side` means not an ally. The generated activity is tagged `goblin` so the ability is identifiable; the Foundry action's trait list is empty.
- **Initiative.** `startEncounter` rolls each participant's initiative statistic (Perception for this goblin) with a `rollInitiative` step: a d20 plus that modifier, no DC and no degree. Ties keep the input order. GM Core leaves ties to the GM; that order is the GM's prior ordering. A creature at 0 HP dies through the existing World hooks and leaves initiative.
- **New steps.** `move` is used by Stride and by Step (and by Goblin Scuttle's Step). `setEncounter` is used by `startEncounter` and `endEncounter`. `rollInitiative` is used once per participant in `startEncounter`. `countAttack` is used by Strike and Power Attack. `spendAmmo` is used by Strike when the chosen strike has ammo.
- **M4.1 modifier `on` and predicates.** Step-scoped modifier hooks name an exact step kind (`on: "attackRoll"` / `on: "rollInitiative"`) and are skipped by `effective()`. `when.field` reads a path on the actor (or target when `self: "target"`). `when.fields` requires every entry. `gtPath` compares against another path and passes when that path is missing or not a number. `ltePath` fails in that case. `when.effect` matches an effect slug on the hook bearer (`present` defaults to true). `when.withoutTrait` is the inverse of `when.trait` on `step.params.traits`. `when.param` reads a step param. `when.encounterSides` counts distinct living sides in `encounter.order` (no `side` is its own side). Modifier values may be `{ field, mul? }` or `{ derived, mul? }`; `rangeIncrementsBeyond` is the closed derived name for extra range increments from the activity strike and grid. `effective()` passes the modifier's bearer into `whenMatches`.
- **Encounter auto-end.** After `leaveInitiative`, if the leaver is dead and `encounterSides` is at most 1, a World `after` hook queues `setEncounter {clear:true}`. The same clear runs after `knockOut` when that target is unconscious, not dying, and the count is at most 1.
- **Turn order.** During an encounter, `startActivity` for a participant who is not the current turn is `notYourTurn`, except reactions and free activities. Free activities marked `turnBound` (`start-turn`, `end-turn`, `recovery-check`) are also `notYourTurn` off-turn.
- **Schema v7.** `encounter.turn` is removed. Older files are `unsupportedSchema`.
- **Schema is 11.** Campaigns store `worldMapId`. Maps store `parentMapId`, `linkSeq`, prompt, description, generation tags, and visibility. World effects include participation `tag` hooks and Shield Block. Immunity, weakness, and resistance are `iwr` hooks on an effect. A generation tag is not a trait and does not match a hook. Older files are `unsupportedSchema`. There are no migrations.

## M5 one combat

- **Prone** (Player Core Remaster, Prone, Drop Prone, Stand, and Crawl). Drop Prone is one action with the move trait and sets the prone attribute. Stand is one action with the move trait and removes it. Crawl is one action with the move trait. Its requirements are that the actor is prone and that Speed is at least 10 feet (Player Core Remaster, Crawl). The Speed check is `speedBelowTenFeet` in `move.step.ts`, the same predicate Step's move step uses, evaluated as a Crawl requirement so `legalCommands` withholds Crawl when Speed is below 10. Crawl moves the creature 5 feet onto one adjacent square while leaving prone in place. While prone, the creature is off-guard and takes a circumstance −2 to attack rolls; those are modifier hooks, and Stand removes them by removing prone. While prone the only move actions the forbid hook allows are Crawl and Stand. That limit is a World `before` hook on `startActivity`: `{ op: "forbid", reason: "prone" }` when the actor has the prone attribute, the activity has the `move` trait, and the kind is not `stand` or `crawl`. Crawl's `move` step carries the `move` trait, so a reaction triggered by a move action can trigger. A separate off-guard condition is not written when dropping prone, so Stand does not clear off-guard that came from somewhere else.
- **Nonlethal Strike** (Player Core, Nonlethal attacks). A melee weapon can be used to make a nonlethal Strike with a circumstance −2 penalty. A weapon with the nonlethal trait is always nonlethal and does not take that penalty, and it is not offered as a lethal Strike. A ranged weapon without the trait cannot make a nonlethal Strike. The flag is an activity param (`nonlethal: true`) copied onto the attack roll and onto `applyDamage`.
- **Immunity, weakness, and resistance** (Player Core, Immunity, Weaknesses, and Resistances). Immunity is checked first and negates that damage instance: weakness and resistance do not apply to it and it does not reduce HP. Only the highest applicable weakness applies, and only the highest applicable resistance applies. They are not added together. A resistance entry of `all` or `all-damage` matches every type. `physical` matches bludgeoning, piercing, and slashing. An `except` entry uses that same match and excludes the row. `applyImmunity`, `applyWeakness`, and `applyResistance` are separate steps used for every damage instance of every source, so a feat can hook one of them. The World `damage` core rule's `before` hook routes creature HP damage through `resolve-damage` in that order, with `applyShieldBlock` between weakness and resistance, then `applyDamage`. `reduceDamage` runs on `applyDamage` after resistance. Shield Block does not adjust the rolled total. Condition-named immunities are the same `iwr` hooks. They change a damage instance only when the type matches (poison, bleed). There is no separate condition-immunity system, so the skeleton guard's unconscious immunity does not stop nonlethal damage from making it unconscious.
- **Nonlethal damage** (Player Core, Knocked Out and Dying). Damage that reduces a creature to 0 HP and is nonlethal makes the creature unconscious, not dying and not dead. That includes PCs. There is no automatic wake on a later turn. Healing that raises HP above 0 removes unconscious. Damage that hits a creature who is already dying increases dying even when the damage is nonlethal.
- **Dying and wounded** (Player Core, Knocked Out, Dying, Wounded). A PC reduced to 0 HP by lethal damage gains dying 1, or dying 2 when the hit was a critical success. If the PC is already wounded, that dying value increases by the wounded value. Gaining dying does not itself increase wounded. An NPC reduced to 0 HP by lethal damage dies. Dying equal to 4 minus doomed kills; that death does not also increase wounded. Losing the dying condition increases wounded by 1. Two ways lose it: a recovery check that brings dying to 0 (the creature stays unconscious at 0 HP), or healing that raises HP above 0 (dying and unconscious both go away). An override that sets HP to 0 writes HP and fires nothing, so nobody becomes dying, unconscious or dead. Healing through `setField` or `override` does not wake anyone; only the `heal` step does.
- **Recovery checks** (Player Core, Recovery Checks and Flat Checks). At the start of the dying creature's turn, a flat check against DC 10 + dying value. Critical success reduces dying by 2, success by 1, failure increases it by 1, critical failure by 2. The check is a `savingThrow` with stat `flat`, label `recovery`, and that raw DC. A flat check adds no modifiers, bonuses, or penalties: the `flat` stat matches no modifier selector, so `all-checks` and `all-dcs` hooks do not apply and the total is the d20. A natural 1 or 20 still shifts the degree. Doomed is subtracted only from the death threshold, not from this DC.
- **Frightened** (Player Core, Frightened). The value is a status penalty to all checks and DCs. It decreases by 1 at the end of the creature's turn. An override that removes it mid-encounter stays removed; the end-of-turn hook sees no value and does not write a negative.
- **Encounter end.** `encounterSideCount` counts creatures still in `encounter.order` who lack the `out-of-encounter` tag. Dead and unconscious creatures have that tag, so neither counts. Unconscious creatures stay in the order (`out-of-turn-order` stays on dead only). "Only one side has living combatants" means at most one distinct side among those who count; a creature with no side is its own side. The encounter ends from a World `after` hook on `leaveInitiative` when the creature who left is dead and that count is at most 1, and from the same `setEncounter {clear:true}` after `knockOut` when the target is unconscious, not dying, and the count is at most 1. `killEntity` writes dead, the dead hook leaves initiative, and the hook ends the encounter when one side remains. The recorded end is an `encounterEnded` event and `encounter` set to null. There is no win or loss field.
- **Skeleton guard** (Monster Core, via the Foundry pack at commit `be4ab21`). Level −1, AC 16, HP 4, Perception +2, Fort +2, Ref +8, Will +2, Speed 25. Strikes: scimitar +6 (1d6+2 slashing), claw +6 (1d4+2 slashing), shortbow +6 (1d6 piercing). Resistances 5 to cold, electricity, fire, piercing and slashing, stored as `iwr` hooks on `eff_iwr`. Immunities, also hooks: death-effects, disease, paralyzed, poison, unconscious, bleed. Void Healing is not implemented. A slashing Strike whose raw damage is 5 or less is reduced to 0 and does not kill.
- **Level-1 fighter** (Player Core Remaster, character creation, not a named iconic). Human, Str +4, Dex +1, Con +2, Int 0, Wis +1, Cha 0. HP 20 (ancestry 8 + class 10 + Con 2). Chain mail, AC 18 (10 + Dex cap 1 + trained 3 + item 4). Perception trained +4. Fortitude expert +7, Reflex trained +4, Will trained +4. Speed 20. Longsword +7, 1d8+4 slashing, versatile P (the trait is stored as `versatile-p` and does not switch damage type). Fist +7, 1d4+4 bludgeoning, agile, finesse, nonlethal, unarmed. Steel shield, hardness 5, HP 20, Broken Threshold 10, and the Shield Block feat. Athletics +7. No Reactive Strike.

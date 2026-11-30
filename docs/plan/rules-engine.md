# Rules engine

Design as agreed through M3.3.

## Goals
- **Most of the game resolves without intelligence**, human or AI. Coded coverage plateaus around the common ~80% of content (basic actions, conditions, monster Strikes, common spells and feats); the rest goes through decision pauses by design.
- **Every number can be explained:** which roll, which modifiers, which effect.
- **Everything the rules do is data in the log**, so undo, rewind, replay and audit keep working unchanged.

## All game systems are activities, steps and hooks
Every rule of the game is an activity (`*.activity.ts`, activities.md), a step (`*.step.ts`), a hook carried by an effect (hooks.md), or content data (content.md). No rule decisions live anywhere else.
- **Allowed engine plumbing:** the runner, queue, scope walk, `effective()` collection, dice, rng, registries, placeholders and store.
- **Allowed helpers:** pure math helpers called by a step that make no rule choice (`degreeOf` for attack/save steps, temp-HP-first `computeHpAfterDamage` for `applyDamage`, `typeMatches`).
- **Not allowed:** anything that decides *what happens next* (death, dying, KO, leaving initiative, turn bookkeeping, condition implications) outside a step, activity or hook. `effects.ts` keeps only effect plumbing (`buildEffect`, add/remove/adjust).

## Registries (compile-time discovery)
- One file per kind: steps `rules/steps/<kind>.step.ts` (`defineStep`), commands `commands/<kind>.command.ts` (`defineCommand`; zod schemas in `commands/schemas.ts`), hook kinds `rules/hooks/<kind>.hook.ts`, before-ops `rules/before/<op>.beforeop.ts`, placeholders `rules/placeholders/<name>.placeholder.ts`, activities `<kind>.activity.ts` (`defineActivity`). Registration is by the exported `kind`, never the path; folders only group. Shared helpers (damage, IWR, rolls) are plain modules and not discovered. The queue loop, pause/resume, step guards and event emission live in `rules/runner.ts`; `execute.ts` looks up the command registry.
- `bun run gen:registry` (`scripts/gen-registry.ts`) globs the suffixes with `Bun.Glob`, skips any `__fixtures__` path segment, sorts by path and writes the committed `packages/core/src/registry.generated.ts` (static imports). `typecheck`, `pretest`, `prebuild`, `build:win`, `build:linux` run it first; `bun run check:registry` fails on a stale file and CI runs it before typecheck (Linux) and before the build (Windows). Paths normalize to `/`, CRLF is ignored, `.gitattributes` pins the file to LF. `registry.test.ts` renders the generator in memory and compares with the committed file.
- `buildRegistry(defs, expectedKinds)` runs inside `gen:registry` and when the generated module loads. It throws on a duplicate kind (naming both files), two command kinds that differ only by case, a kind in `STEP_KINDS` / `COMMAND_KINDS` / `HOOK_KINDS` / `BEFORE_OP_KINDS` / `PLACEHOLDER_NAMES` / `ACTIVITY_KINDS` with no handler, a handler whose kind is not listed, and a code hook whose `on` is not in `STEP_KINDS`. The const arrays match the unions, so drift is a type error.

## Steps
- A step is a plain object `{ kind, params, as? }`; params are zod-validated per kind and each kind declares its output schema. A new step kind needs **two real uses** in content; otherwise write it in activity code from existing steps or use a decision pause.
- Step kinds: `spendActions, attackRoll, savingThrow, rollInitiative, rollDamage, applyImmunity, applyWeakness, applyResistance, applyShieldBlock, applyDamage, heal, addEffect, removeEffect, adjustEffect, adjustActivity, startActivity, setAttribute, adjustAttribute, startDying, knockOut, die, leaveInitiative, turnStart, turnEnd, expireEffects, resetActions, countAttack, spendAmmo, reaction, needsDecision, move, setEncounter, rollTable, generate`. `rollTable` and `generate` are the generator runner. The `generate` activity calls each once per top-level run. Nested tables call the same pick and materialize functions from inside `generate`, which is their second use. Nested work does not spawn child activities. `die`, `knockOut`, `startDying` are plain attribute writes. `adjustActivity { activity, field, op: set|add|sub|min, value }` writes activity fields from hook offers. `startActivity` as a step lets a reaction start a child. `applyDamage` writes creature HP only. Multiple attack penalty and range-increment penalties are World-root core-rule modifier hooks on `attackRoll` (`rules/core/multiple-attack-penalty.rules.ts`, `rules/core/range-increment.rules.ts`).
- **Damage.** `rules/core/damage.rules.ts` is the only routing point, and it routes as hook data. Its World effect has a `before` hook on `applyDamage` whose `when.params` require a target and `routed` not equal to true. `applyDamage`'s precondition has already required that target to be a creature. The hook's `replaceStep` op substitutes `startActivity` of `resolve-damage`, copying amount, type, raw, nonlethal, crit, and traits with `{ param }`. Healing does not go through it. `resolve-damage` is free and is not offered by `legalCommands`. For each damage instance it runs `applyImmunity`, then `applyWeakness`, then `applyShieldBlock`, then `applyResistance`, then `applyDamage` (`routed: true`, so the hook does not match again). Immunity that negates the instance stops the chain before hardness: no weakness, no shield damage, no resistance, no HP loss, and no `damageDealt`. Otherwise only the single highest matching weakness and the single highest matching resistance apply. `applyShieldBlock` no-ops unless some activity in the parent chain has `fields.shieldBlock === true`. When it runs, one hardness pool lives on that activity as `fields.shieldBlockPool` (the shield's hardness on the first instance, including a stored 0 later). It absorbs `min(pool, amount)` and both the creature and the shield take the remainder. Shield HP is a field write, not creature IWR. The event is `shieldBlocked` and names the shield, hardness, absorbed amount, and damage dealt to the shield. `reduceDamage` before-hooks on the final `applyDamage` run after resistance and before HP loss; a resumed step recomputes from `preReduce`. The same op on an IWR step lowers candidate values before that highest is chosen. `raw` is the amount before immunity, weakness, and resistance. `afterIwr` is the amount after those three and after `reduceDamage`. A Strike with two damage types runs the chain twice and shares one hardness pool, in instance order. Weapon traits go on the first instance. Deadly is folded into the first instance of the weapon's damage type. `applyImmunity`, `applyWeakness`, `applyResistance`, and `applyShieldBlock` run for every instance of every damage source (Strike and the damage command). The shield step's second use is that same pair of callers: it no-ops when the flag is absent, the same justification as the IWR steps. `replaceStep` is generic and has this one content use: the next rule that must turn one step into another reuses it, so a damage-only op is not added. The debug trace records the hook as matched on `applyDamage` and a `before` entry with op `replaceStep`.
- **Degrees:** success at DC or above, crit success at DC+10, failure below DC, crit failure at DC−10 or lower; a natural 20 moves the degree one step up, a natural 1 one step down.
- `rollDamage` rolls. A reaction on that step can set `fields.shieldBlock` on the activity before `resolve-damage` starts. `applyDamage` writes creature HP only after immunity, weakness, shield hardness, and resistance.
- Placeholders (`$value`, `-$value`, `$casterSpellDC`, `$target`, `$self`, `$actor`, `$remaining`, `$damageType`, `$activity`, `$parent`, `{attr: <slug>}`, and `{param: <name>}`) resolve at run time. `{param}` copies one param from the step being resolved.

## The runner and the shared queue
`campaign.pending` is **one shared queue** per campaign: `{ queue: [{ activityId, step, depth, id }], paused?, resolvedStepIds, answeredStepIds, consumedReactionEffects, reactionOrder }` (front = next). `id` is runner-assigned so a reaction pause finds the same entry after a restart. Per-encounter queues can come later if needed.

```
for the front activity that has no queued steps and is not done or waiting:
  call run(a, a.step) (or command.steps for a command-owned activity)
  → push the returned `do` steps (front for a child)
  → write a.step = next (or a.done = true): one engine event, pins respected
loop:
  pop the front entry; if its activity is cancelled, drop it
  → re-check its preconditions (skip with a note if they fail)
  → before-hooks (may alter params, replace the step via `replaceStep`, reject via `forbid`, or pause for a decision)
  → run the step handler (dice from the seeded RNG)
  → write one event (causedBy the root; dice; patches minus pinned writes; skip notes)
  → write the output at a[step.as ?? step.kind] (engineSet)
  → after-hooks and reactions ("after roll, before the activity continues":
    they may change a.attackRoll.degree, retarget, set a.cancelled, change
    a.rollDamage.total, or start a child activity)
  → when an activity has no queued steps left: call run again, or remove the entity if done
until the queue is empty or a decision pauses it
```

- **No replay.** Resume after a pause or restart reads `a.step`, the activity entities and the queue from state. Nothing re-runs. Only the paused step is re-validated: if an override during the pause broke its preconditions (target gone, shield lowered), the rest of the activity is cancelled with a note.
- `run` is called only between steps, so it always sees what hooks and reactions wrote.
- **One command, one transaction.** The command that starts an activity (or answers a decision) runs the queue until it is empty or paused; `resolveDecision` resumes it. The queue is state, so fold, snapshots and undo cover it and a pause survives restart. `activityAdvanced` events are written when `run` refills the queue.
- **Limits:** 200 steps per top-level activity tree (children included) and depth 16 (child nesting plus hook depth). Exceeding either rejects the command and writes nothing (`depthLimit`). This guards against hook bugs; it is not a game rule.

## Engine trace
`execute` accepts an optional tracer. While a command runs, the tracer records plain JSON entries: `step` (pop, run, skip, with depth), `activity` (start, end), `hook` (matched or skipped), `modifiers` (applied, suppressed, total), `before` (rollTwice, reduceDamage, forbid, replaceStep), `roll`, `reaction`, `pause`, `timing` (turnStart, turnEnd, expire), `reject`, `denial`, and `event`. No rule reads the trace. A missing tracer does no trace work: call sites skip the branch before they build strings or entries. The trace is not stored, does not change events, rolls, or state, and does not bump `SCHEMA_VERSION` (currently 14). The server builds one only when a connection on that campaign has asked for debug.

## Decision pauses
When code can't resolve a step (vague rules text, creative skill use, a GM ruling, targeting on a theater-of-mind map, ambiguous hook order), the engine pauses with a `needsDecision` step:

```ts
interface DecisionRequest {
  id: string; prompt: string; rulesText?: string;   // ORC rules text
  context: unknown;                                 // relevant state, built by code
  allowed: StepKind[];                              // vocabulary the answer may use
  options?: { id: string; label: string; steps: StepAtom[] }[];  // reactions, hook order, DC table
  bounds?: Record<string, unknown>;                 // code-set limits on free params
  decider: { kind: "controller"; entity: EntityId } | { kind: "gm" };
}
// answer: resolveDecision { rootSeq, decisionId, answer: { optionId } | { steps: StepAtom[] } }
```

- The answer is an offered option or a list of **step atoms** (steps without id/depth); they go to the front of the queue for the paused activity and pass the same validation, hooks and pins as code-built steps.
- **The GM answers decisions.** The assistant may propose an answer (an option, or step atoms within `bounds`) that the GM accepts (ai.md). The AI never sets numbers directly.
- **Reaction prompts** are decisions with use / decline options and `decider` = the reacting creature's controller.
- Who may answer: the GM, or the controller of the reacting creature for a reaction. Undo during a pause: state.md.

## Effective stats and modifiers
Effective stats (AC, saves, skills, Perception, attack, speed, DCs, and the `flat` check) are **computed by one pure function** from base fields plus collected modifier hooks; never stored. A `flat` check matches no selector, so `all-checks` and `all-dcs` hooks do not apply and its value stays 0.

```ts
interface ModifierDef { slug: string; type: ModifierType; selector: Selector; value: number | "$value" | "-$value" | { attr: string } }
type Selector = "all-checks" | "all-dcs" | "ac" | "attack-roll" | "perception" | "fortitude" | "reflex" | "will"
  | "saving-throw" | `skill:${string}` | "damage" | "speed";
interface EffectiveStat { stat: string; base: number; value: number;
  applied: { slug; type; value; from; source? }[]; ignored: { slug; type; value; from; why: "stacking" }[] }
function effective(state: WorldState, id: EntityId, stat: string): EffectiveStat;
```

- **Stacking (PF2e):** per type (status, circumstance, item) only the highest bonus and the worst penalty apply; untyped penalties all stack; untyped bonuses stack as Foundry does (`docs/rules-questions.md`). Proficiency is a typed modifier. The first equal value wins, the creature's own effects first.
- **Implications are modifier hooks** in core content (unconscious ⇒ blinded/off-guard modifiers, prone ⇒ off-guard and −2 attack), so removing the parent removes them. There is no read-time implication code. One-time results (falls prone, drops items) are steps. Prone's movement limit is a World `before` hook on `startActivity` with `{ op: "forbid", reason }`, matched by `when.activityTraits` and `when.notActivityKinds`, evaluated before the activity is written. Participation (perception, acting, occupancy, turn order, encounter sides) is a `tag` hook on the World rule, read by `hasTag` (hooks.md). Removing that hook removes the tag. The attribute stays the only stored flag.

- **The "why":** roll cards show the breakdown and each `RollRecord` stores applied modifiers. The entity's own `self` effects have `from` = effect label (`frightened 2`) and no `source`; any other bearer has `from` like `ring-ward (item Ring)`, `blessed (map Hall)`, `courage (aura Bystander)` and `source: { kind: item|feature|creature|map|aura, id, name }`. `effective()` on a non-creature is zeros.

## Risks and guards
1. **Content volume is the real cost.** Coverage plateaus; decision pauses handle the rest.
2. **Step vocabulary creep.** Two real uses per new step kind (above).
3. **Hook interaction bugs.** Every interaction found gets a scripted-dice scenario test, plus fast-check properties (stacking, add-then-remove restores effective stats, fold determinism with effects and a pending queue).
4. **Targeting and geometry** need the map; on gridless maps they become decision pauses (questions.md Q3).
5. **Mid-action pause with undo and multiplayer:** the queue is state, undo removes the whole tree, busy actors are blocked, overrides re-validate.
6. **Overrides producing "illegal" state:** hooks are tolerant; hard invariants reject only structural breakage.
7. **Explainability:** the "why" breakdown and one event per step.
8. **Performance** is not a concern at tabletop scale.

## Phase 1 module scope
| Module | Phase 1 | Milestone | Out |
|---|---|---|---|
| rng / dice | Seeded PCG32, unbiased `int(1..n)`; `NdX`, `±k`, multiple terms, crit doubling; faces stored | M2 | keep-high/low, exploding |
| modifiers / checks | Typed stacking, selectors, "why"; d20 + mods vs DC, ±10, nat 20/1 | M2 | Foundry predicates |
| effects, authority | Effects as state with durations; override bypass; pins skip-and-note | M2 | |
| runner, hooks, decisions | Shared queue, five hook kinds, ordering, fortune/misfortune, reaction prompts, `needsDecision`, `cancelAction` | M3–M3.2 | |
| hook scope | Effects on any bearer, reach, scope walk | M3.1 | aura radius |
| activities | Activity files, entities, named outputs, children, Shield Block reaction | M3.2 | |
| slash + systems | Registry slash, attributes + hooks, consequences and turns as hooks/activities | M3.3 | |
| content | Goblin warrior and skeleton guard via import, one hand-authored L1 fighter, rule-element mapping, attribute IWR | M4–M5 | PC builder, spells, kobold warrior |
| grid | 5-ft squares, 5/10 diagonals, size span, reach, range increments (−2 each, max 6) | M5 | walls/LOS/cover, difficult terrain |
| encounter | Initiative (Perception; verify Remaster tie wording), rounds, 3 actions + reaction, MAP (−5/−10, agile −4/−8) | M5 | Delay/Ready |
| strike/damage | Melee/ranged, crit ×2, deadly, IWR hooks, temp HP, min 1 damage after penalties (resistance may reduce to 0), nonlethal | M5 | fatal; persistent beyond one test effect |
| HP/death | Creatures die at 0 (unconscious if nonlethal); PCs dying 1 (2 on crit) + wounded, recovery flat check DC 10 + dying, dying 4 − doomed = dead | M3.3–M5 | massive damage |
| legal | `legalCommands(state, actor)` → concrete commands; quick actions and assistant tactic suggestions reuse it | M5 | |

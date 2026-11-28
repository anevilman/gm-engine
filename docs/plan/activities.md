# Activities

An activity (Strike, Power Attack, Cast a Spell, Raise a Shield, a monster ability, a turn boundary…) is one file `<kind>.activity.ts`, discovered by `gen:registry` (rules-engine.md). `ACTIVITY_KINDS` matches the union and lists only shipped kinds.

## Templates
Besides `kind` and `run`, a template may declare `cost` (`{ actions: n }`, `{ reaction: true }`, free), `traits`, and `requirements` (a read-only legality check with no side effects, e.g. `(q) => q.wieldsWeapon()`).

`run(a, step)` is a plain function (no generators, no `yield`). The runner calls it with a step counter (first call step 0); it returns `{ do: Step[], next: number }` or `{ do?: Step[], done: true }`:

```ts
export default defineActivity({
  kind: "strike",
  run(a, step) {
    switch (step) {
      case 0: return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1: return { do: [attackRoll(a.actor, a.target)], next: 2 };
      case 2:
        if (a.cancelled) return { done: true };
        if (a.attackRoll.degree === "success" || a.attackRoll.degree === "critSuccess")
          return { do: [rollDamage(a.actor, a.weapon, { crit: a.attackRoll.degree === "critSuccess" })], next: 3 };
        return { done: true };
      case 3: return { do: [applyDamage(a.target, a.rollDamage.total)], done: true };
    }
  },
});
```

- Step builders (`spendActions`, `attackRoll`, `rollDamage`, `applyDamage`, …) are typed helpers returning `{ kind, params, as? }`; they do nothing until the runner executes them. **A builder's function name is its step kind.** Branching lives in `run`; the runner knows nothing about outcomes.
- Shared sub-activities are plain helpers returning a `run` result for a range of indexes, e.g. `basicSave(a, step, 4, { stat: "fortitude", dc, table })` handles steps 4–5 and returns `next: 6`. Planned helpers: `basicAttack`, `basicSave`, `basicDamage`, `applyCondition`.

## Named outputs
Each step's output is persisted on the activity entity at **`a[step.as ?? step.kind]`**: `a.attackRoll` (`{ total, dc, degree, dice, modifiers }`), `a.savingThrow`, `a.rollDamage` (`{ total, instances }`), `a.applyDamage` (`{ applied, skipped }`), `a.spendActions` (`{ spent, left }`). There is no `a.check` or `a.damage`. When the same kind runs twice (Double Slice), the second call names its output: `attackRoll(a.actor, a.target2, { as: "secondAttack" })` → `a.secondAttack`. Without `as`, a repeat overwrites the field; the earlier value stays in its event.

## Starting an activity
One command, `startActivity` (payload field `activity` for the kind), slash `/startActivity <activityKind> <actor> <targets...>`. The assistant may only put it inside a proposal (ai.md). The kind is matched exactly as registered.
- **Legality:** the kind exists, the actor can act, `cost` can be paid, `requirements` hold, targets resolve, and the actor has no unfinished top-level activity. A failure rejects and writes nothing.
- It creates a short-lived **`activity` entity** on the actor's resolved map, a real entity covered by projection, fold, snapshots and undo:

```ts
interface ActivityFields {
  kind: ActivityKind | "command";  command?: CommandKind;   // command-owned (below)
  actor: EntityId; targets: EntityId[];                     // a.target = targets[0]
  parent?: EntityId;                                        // child activity
  step: number;                                             // next run(a, step) index
  done: boolean; cancelled: boolean;
  status: "running" | "waiting" | "paused";                 // waiting = a child is running
  [outputName: string]: unknown;                            // named outputs, zod-validated
}
```

- The `startActivity` event is the **root of the `causedBy` tree**: every step event, hook event, decision answer, child activity and the entity's removal are `causedBy` it (a child's root is `causedBy` the parent step that triggered it), so undo removes the activity with everything it caused.
- The entity is **removed when finished** (`done` and its last steps resolved, or cancelled) by an ordinary event; the history stays in the log.

## Cancelling
When `a.cancelled` becomes true, the runner drops that activity's queued steps and calls `run(a, a.step)` once more so it can return `done` or cleanup steps. Cancelling a parent cancels its unfinished children; a cancelled child does not cancel its parent. `cancelAction` (player-only) removes an activity without calling `run` again; resolved steps stay.

## Several activities at once
- **Child activities.** A reaction or hook may start a child (`startActivity` step). It has `parent` set; its steps go to the **front** of the queue; the parent is `waiting` and its `run` isn't called until the child finishes. The child may write the parent's fields (`cancelled`, `targets`, a named output) through `engineSet`. Children nest to the depth limit. A reaction Strike (Attack of Opportunity) is that shape. The dying recovery check is a child started by the World's `turnStart` timing hook; the engine spawn skips `prepareActivity`, so it still runs while the PC is unconscious.
- **Concurrency: one top-level activity per actor until it finishes.** Otherwise `startActivity` is rejected `actionPending` ("this actor is busy"). A different actor may start one anytime; its steps go to the **back** of the queue, so they wait while the queue is paused. Children are not limited. Non-engine commands (chat, notes, `override`, `pin`/`unpin`, `undo`, `rewind`, `resolveDecision`, `cancelAction`) are allowed anytime.
- **Undo** rewinds to before the root of the latest event's tree, removing children and anything recorded after that root (state.md).

## Hooks and reactions on any step
`before`, `after` and `reaction` hooks may name any step kind and write fields of any in-flight activity through `engineSet` (logged, pins hold). Collected hooks keep the scope-walk order. **Collision rule:** if two reactions want to write the same activity field at the same moment, the engine pauses with the reaction-order decision. **Shield Block** is a reaction on `rollDamage` carried by the Shield Block feat, and only while Raise a Shield is up and the shield is usable. On use it spends the reaction and `adjustActivity` sets `shieldBlock` on that activity. It does not remove Raise a Shield. `resolve-damage` then runs `applyShieldBlock` between weakness and resistance. Decision-card `rulesText` is the reaction hook's `rulesText`.

## Command-owned activities
A command that needs engine steps runs them in an activity entity it owns, not a registered activity kind. The entity has `kind: "command"` and `command: <commandKind>`, so queue, `a.step`, named outputs, hooks/reactions, cancel and undo work as above. `defineCommand` has an optional `steps(a, step)` with the same contract as `run`; the runner looks it up by `a.command` when `a.kind === "command"`.
- `damage.command.ts`: step 0 is `rollDamage` (formula or fixed amount), step 1 is `applyDamage` of `a.rollDamage.total`. A Shield Block feat still pauses on that roll when its `when` matches. The damage core rule's `before` hook then replaces that creature `applyDamage` with `resolve-damage`. Healing stays the heal command.
- `addEffect` / `removeEffect` only pre-queue steps and give no `steps`; the runner finishes the activity when its queued steps drain.
- `"command"` is not an activity kind: `/startActivity command …` is rejected `schema`.

## Shipped activities
`strike`, `power-attack`, `raise-a-shield`, `start-turn`, `end-turn`, `stride`, `step`, `crawl`, `stand`, `drop-prone`, `recovery-check`, `resolve-damage`, `generate` (in `packages/core/src/rules/activities/`) and generated `goblin-scuttle` (in `packages/core/src/content/generated/`). `ACTIVITY_KINDS` equals exactly these. `resolve-damage` and `generate` are free and not offered. `generate` is started by `runGenerator`: step 0 is `rollTable`, step 1 is `generate`. The host may be a map id, so nested tables roll inside that step instead of as child activities. `strike` and `power-attack` run `countAttack` after the attack roll so MAP uses the count from earlier attacks this turn (a miss still counts); future attack-trait actions such as Trip and Grapple include that step too. A Strike hit rolls every damage entry on the weapon. The first roll is `rollDamage`; later entries use `as`. Each total is its own `applyDamage`, and the damage core rule's `before` hook starts one `resolve-damage` per instance. Weapon traits are copied onto the first instance. Deadly, on a critical hit, is added to the first instance whose type matches the weapon type.
- **Variants.** `ActivityDef.variants(q)` returns param objects. `legalCommands` emits one row per variant that `prepareActivity` accepts. Strike offers `{ weapon }` and, for a melee weapon, `{ weapon, nonlethal: true }`. A weapon with the nonlethal trait offers only the nonlethal params. A ranged weapon without that trait has no nonlethal row.
- **Turn-bound.** `turnBound: true` on `start-turn`, `end-turn` and `recovery-check` makes `prepareActivity` return `notYourTurn` when the actor is in the encounter and it is not their turn, even though those activities are free. Other free activities and reactions stay available off-turn. `end-turn` sets `offer: true` so `legalCommands` lists it on the current turn.
- **Prone movement.** While `prone` is set, a World `before` hook on `startActivity` with `op: forbid` rejects every activity whose traits include `move`, except `stand` and `crawl` (`rules/core/prone.rules.ts`). The check is the same one `prepareActivity` uses, so `legalCommands` and `execute` agree, and a rejection writes nothing. Stand requires prone and clears it. Drop Prone requires its absence and sets it. Crawl requires the actor to be prone and Speed of at least 10 feet (the same `speedBelowTenFeet` check Step's move step uses, as an activity requirement), costs 1 action, has the move trait, and moves 5 feet onto one adjacent square. Prone's −2 attack and off-guard AC are modifier hooks, not a second attribute (content.md).
- **Recovery check.** Free, not offered in `legalCommands`. Step 0 is `savingThrow` with stat `flat`, label `recovery`, and DC `10 + dying`. The `flat` stat matches no modifier selector, so the total is the d20. Step 1 adjusts dying by −2 / −1 / +1 / +2 for crit success / success / failure / crit failure. Reaching 0 removes dying and adds 1 wounded; the creature stays unconscious at 0 HP. The dying-threshold `die` hook still runs when the value reaches 4 − doomed.
- **Turns are activities.** `start-turn` / `end-turn` run the steps `turnStart` / `turnEnd` (timing hooks fire on them, e.g. frightened's decrement and the recovery-check spawn), `expireEffects` (duration expiry, matching `duration.of`) and `resetActions`. Timing pushes are queued in front, so recovery runs before expiry and the action reset. In an encounter, `end-turn` finishes with `startActivity(start-turn, next participant)`. They are real activities because a turn boundary is a game system content and the Phase 2 AI must see and hook.
- `killEntity` is a GM-only command that sets `dead` through steps; World hooks leave initiative and may end the encounter (content.md).

## Fixtures (test-only activities)
- Test activities (`test-venom-bolt`, `test-damage`, `test-ruling`, `test-child`, `test-limit`, `engine-steps`) and test content (`test-nauseated`, `test-fortune`, `test-react-a`, …) live in `packages/core/src/__fixtures__/`. `gen:registry` skips `__fixtures__`, so they never reach `registry.generated.ts` or the exe.
- Tests register them with `withTestActivities(fixtures)`, which builds a registry from shipped + fixture entries with the same `buildRegistry` checks and injects it for that test only.
- Tests assert: no shipped activity, step, hook, effect or content id starts with `test-`; every file under `rules/activities/` is shipped (kind in `ACTIVITY_KINDS`, no `test-` file name, no import from `__fixtures__`); no file outside `__fixtures__` or `*.test.ts` imports from `__fixtures__`. In production `/startActivity test-damage` is an unknown activity.

## Purity lint
Activity code must not use `Math.random`, `Date`, timers, I/O, module-level mutable state, or direct store/`WorldState` access. All dice and state go through steps and the activity entity (plus the read-only `requirements` view). An ESLint rule on `*.activity.ts` enforces it, so a `run` call is a pure function of `a` and `step` (unit-testable per index) and every effect is in the event log.

## Scaling to thousands of activities
- A small, slowly growing set of step kinds (estimate 50–100 at full coverage), with the two-real-uses rule; oddballs add a reusable step kind.
- Shared helper sub-activities keep most activities to a few lines.
- **Generated content:** the M4 ORC import generates first-class `*.activity.ts` and `*.step.ts` into `content/generated/` (marked generated, never hand-edited), discovered by the same generator. **No overrides:** any duplicate kind, generated or hand-written, fails the build; wrong imported content is fixed in the importer and regenerated.
- Hooks on effects stay data. Activity templates are code compiled into the binary, not campaign data, so "no code in content" holds for everything stored in a campaign file.

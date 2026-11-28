# Effects and hooks

## Effects are state
- Spell effects, feats, runes, stances, items and the rules content behind attributes are **effect instances on a bearer**: a creature, item, feature, or any map (World included; `MapNode.effects`, default `[]`). They are added and removed by events, so they are logged and undoable. Entity effects live in the entity JSON; map effects in `maps.effects`.
- **Hooks live on effects.** Adding an effect adds its hooks; removing it removes them. There is no global code hook registry.
- **Hooks are data, never code.** A hook names a fixed hook kind and refers to built-in step kinds. Content never contains functions or expressions, so effects stay serializable, explainable in the log, and importable from Foundry data.
- **Generation tags are not traits.** `generationTags` on a map or entity is a separate field. `when.trait` reads step `params.traits`. `when.activityTraits` reads the activity registry. `when.allyTrait` reads `fields.traits`. A `tag` hook is a participation flag read by `hasTag`. Hook scope and hook labels do not read `generationTags`.

```ts
interface EffectInstance {
  id: string;                         // unique per bearer: eff_<cmdId> (command applies it) or eff_<cmdId>_<stepId> (queue)
  slug: string;                       // "raise-a-shield", a core rules slug
  kind: "spell" | "feat" | "stance" | "rune" | "item" | "other";   // no "condition"
  value?: number;
  source?: { entity?: EntityId; rootSeq?: number };
  duration: Duration;
  hooks: Hook[];
  templateRef?: { templateId: string; templateVersion: number };
}
type Duration =
  | { kind: "unlimited" }
  | { kind: "rounds"; n: number; endsAt: "turnStart" | "turnEnd"; of: EntityId }
  | { kind: "untilTurnStart" | "untilTurnEnd"; of: EntityId };

type Hook = (
  | { kind: "modifier"; mod: ModifierDef }
  | { kind: "before"; on: StepKind; when?: HookWhen; op: BeforeOp }
  | { kind: "after"; on: StepKind; when?: HookWhen; push: StepAtom[] }
  | { kind: "timing"; at: "turnStart" | "turnEnd" | "expire"; push: StepAtom[] }
  | { kind: "reaction"; on: StepKind; when?: HookWhen; offer: StepAtom[]; label: string; rulesText?: string }
  | { kind: "iwr"; iwr: "immunity" | "weakness" | "resistance"; type: string; value?: number; exceptions?: string[]; when?: HookWhen }
  | { kind: "tag"; tag: string; when?: HookWhen }
) & { reach?: "self" | "carrier" | "map" | "aura" };

type BeforeOp =
  | { op: "rollTwice"; keep: "higher" | "lower"; tag: "fortune" | "misfortune" }
  | { op: "reduceDamage"; by: number | "$value"; type?: string }
  | { op: "forbid"; reason: string }
  | { op: "replaceStep"; step: StepAtom };
interface HookWhen {                  // closed set
  self?: "actor" | "target"; damageType?: string; trait?: string; degree?: Degree[];
  attr?: { slug: string; gt?: number; eq?: number | boolean; present?: boolean };
  field?: { path: string; gt?: number; eq?: number | boolean; present?: boolean; gtPath?: string; ltePath?: string };
  fields?: { path: string; gt?: number; eq?: number | boolean; present?: boolean; gtPath?: string; ltePath?: string }[];
  effect?: { slug: string; present?: boolean }; // on the hook bearer; present defaults to true
  param?: { name: string; gt?: number; eq?: number | boolean; ne?: number | boolean | string; present?: boolean };
  params?: { name: string; gt?: number; eq?: number | boolean; ne?: number | boolean | string; present?: boolean }[];
  activityTraits?: string[];          // startActivity params.kind has every trait
  notActivityKinds?: string[];        // startActivity params.kind is not listed
}
```


## The seven hook kinds
1. **modifier**: plain data read when stats are computed (rules-engine.md). Typed bonus/penalty with a selector; the value may be `$value`, `-$value`, `{attr: <slug>}`, `{field, mul?}` or `{derived, mul?}`. An optional `on` names an exact step kind (MAP and range-increment are World-root modifier hooks on `attackRoll`).
2. **before**: changes a step before it resolves (fortune/misfortune roll twice, reduce damage, replace the step), or rejects it with `forbid`. Fortune/misfortune apply to queue steps (`attackRoll`, `savingThrow`), not the standalone `rollCheck` command. `reduceDamage` on `applyDamage` lowers the amount after resistance. The same op on `applyImmunity`, `applyWeakness`, or `applyResistance` lowers each matching IWR candidate before the highest is chosen, which is how a feat ignores resistance or overcomes immunity. `replaceStep` (`{ op: "replaceStep", step }`) substitutes the step that is about to run. The template's params resolve placeholders, including `{ param: "<name>" }`, which copies one param from the step being replaced. A copied value of `undefined` is omitted. The first matching `replaceStep` in scope-walk order wins, and before-hooks then run on the substitute, so the new step can match its own hooks. The op is generic: it does not know which step it writes. Shipped content uses it once, on the World `damage` core rule, to turn creature HP `applyDamage` into `resolve-damage`. A second shipped substitution is not invented; the next rule that needs one reuses this op. The trace shows that hook as matched and a `before` entry whose op is `replaceStep`. `forbid` (`{ op: "forbid", reason }`) matches a `before` hook on `startActivity`. `prepareActivity`, `beginActivity`, and the `startActivity` step all run that check before an activity entity is written. A match returns `{ ok: false, reason: "invariant", detail: reason }`, the same shape as a failed requirement. The log, action spend, `activityStarted`, and reactions stay unchanged. `when.param` matches one step param. `when.params` matches every listed param. `present: false` means absent, and also false, 0, or null. `ne` means not equal. `when.activityTraits` requires every listed trait on the activity named by `params.kind`. `when.notActivityKinds` excludes kinds. Both fields match only a `startActivity` step. The first matching `forbid` in scope-walk order wins.
3. **after**: pushes steps (persistent damage after a hit, drained lowering max HP, death at 0 HP).
4. **timing**: `turnStart` / `turnEnd` (fire on the `turnStart` / `turnEnd` steps of the turn activities) and `expire`.
5. **reaction**: pauses the queue with a use/decline decision (Attack of Opportunity, Shield Block). Optional `rulesText` on the hook is copied onto the decision card. A reaction on an item or a map does not spend a reaction.
6. **iwr**: one immunity, weakness, or resistance entry on the bearer. `{ iwr, type, value?, exceptions?, when? }` plus reach (default `self`). It does not name a step. `applyImmunity`, `applyWeakness`, and `applyResistance` each collect the entries of their own kind that reach the damage target. Immunity has no stored value and counts as 1. `exceptions` uses the same type match and drops the entry.
7. **tag**: a participation flag `{ tag, when?, reach? }`. It does not name a step and it is not stored on the creature. `hasTag(state, entityId, tag)` collects `tag` hooks that reach that entity and keeps the ones whose `when` matches. World-root rules contribute the tags while the attribute is present, so an override that changes the attribute changes the tags on the next read. Shipped tags are `no-perception` (perceivers), `cannot-act` (activities, legal targets, joining an encounter), `no-occupancy` (a square is empty), `out-of-turn-order` (`$next` skips them), and `out-of-encounter` (side count, and the struck-through token). The dead rule contributes all five. The unconscious rule contributes `no-perception`, `cannot-act`, and `out-of-encounter`. It does not contribute `no-occupancy` or `out-of-turn-order`, so an unconscious creature still occupies a square and stays in initiative for recovery checks while the encounter runs.

## Exact step kinds
Every `before` / `after` / `reaction` hook names an exact step kind (`attackRoll`, `savingThrow`, `rollInitiative`, …). Modifier hooks may name one too (`on: "attackRoll"` for MAP and range). There is no `on: "check"` or other umbrella value. Code hooks are checked against `STEP_KINDS` by `buildRegistry`; an unknown or missing kind fails the build. `addEffect` and `setField` reject a stored effect whose hook `on` is not a registered step kind (`schema`).

## Tolerant hooks
Every hook checks its preconditions against current state and does nothing if they don't hold (frightened's decrement when an override already removed it; a recovery check on a PC an override made not dying). Hooks never "fix" overridden state.

## Reach
Optional on every hook; absent means `self`.
- `self`: the bearer is the involved entity.
- `carrier`: the bearer was reached because the involved entity carries it (depth ≤ `MAX_CARRY_DEPTH`). It does not also apply to the bearer; a sword that affects itself and its wielder uses two hooks.
- `map`: an entity bearer applies to every entity on its resolved map (including itself and what is carried there). A map bearer applies to anything whose map is that map or a descendant. Core rules content sits on World with reach `map`, so it covers every creature.
- `aura`: an entity bearer on the same resolved map as the involved entity, including the bearer. No radius yet; coordinates are not consulted.

## Scope walk (`rules/scope.ts`: `scopeWalk`, `collectHooks`)
Breadth-first; at each depth children are sorted by entity id; `MAX_CARRY_DEPTH = 4` (depth 4 reached, 5 not). For one involved entity E:
1. E itself.
2. What E carries, recursively, to depth N.
3. Other entities located on E's resolved map (top-level, sorted by id, excluding E), each followed by what it carries.
4. The map E is on.
5. Each parent map up to World.

- An entity carried off a map resolves its map through the carrier chain (`resolveMapId`); if none, steps 3–5 are skipped.
- A bearer reached twice is kept once, keyed by bearer kind, bearer id, effect id and hook index; the first occurrence keeps its position. Several involved entities are walked in `involvedIds` order and concatenated.
- `Collected` has `bearer: { kind: "entity" | "map", id }`, `entityId` (bearer id), `appliesTo` (first involved entity that reached it) and `appliesToAll` (all of them). `when.self` checks `appliesToAll`, so a map hook with `when.self: "target"` reached first from the actor still fires once for the target.
- `effective()` uses the same collection for modifier hooks (labels in rules-engine.md).

## Timing and expiry
`turnStart` / `turnEnd` timing hooks fire for the actor whose turn it is: its own effects and the World core-rules hooks that reach it with reach `map` (frightened's decrement on `turnEnd`; the recovery-check child on `turnStart` while dying). Those pushes are queued in front of the rest of the turn activity. Duration expiry (`expireEffects` step) scans every entity and every map and matches `duration.of`. Creature-only rules (spending a reaction, dying) no-op on items and maps. A `heal` after-hook wakes a dying or unconscious creature whose HP is above 0; `{ attr, neg, add }` on that hook reads the target when `when.self` is `"target"`.

## Ordering
When several hooks apply to one step:
1. **Fixed order by hook kind:** before-hooks, resolve, after-hooks, then reaction prompts. Timing hooks run at their timing step, in effect-add order.
2. **PF2e rules where they exist:** fortune and misfortune cancel; several fortune effects still roll only twice; immunity, then weakness, then resistance; modifiers follow stacking.
3. **Commutative ops** (declared per `BeforeOp` / step kind, e.g. extra damage dice) apply in effect-add order.
4. **Otherwise a decision pause** asks which order (Phase 1: any player acting as GM). **Who decides:** a reaction prompt goes to the reacting creature's controller; any player may answer any decision, and the AI may answer when the decider is `gm` or a gm-controlled entity. Two reactions writing the same activity field also pause for order.

Collected hooks are otherwise in scope-walk order, which is deterministic.

## Commands on effects
`addEffect` / `removeEffect` take a bearer as an entity id or map id; the slash forms also resolve a unique case-insensitive name. An id or name that matches both an entity and a map is ambiguous.

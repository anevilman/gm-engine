import { attributeNumber, hasAttribute, isCreature } from "../location.ts";
import { getActivityRegistry } from "../registry.ts";
import type { Trace } from "../trace.ts";
import type { Hook, HookWhen, Step, WorldState } from "../types.ts";
import { typeMatches } from "./damage-type.ts";
import { gridDistanceFt, squareOf } from "./grid.ts";
import { collectHooks, type Collected } from "./scope.ts";

export type { Collected } from "./scope.ts";
export type { FortuneMode } from "./before/rollTwice.beforeop.ts";
export { fortuneMode } from "./before/rollTwice.beforeop.ts";

export { typeMatches } from "./damage-type.ts";

export function involvedIds(step: Step, actor: string): string[] {
  const ids = [actor];
  const params = step.params;
  for (const key of ["target", "who", "actor"]) {
    const value = params[key];
    if (typeof value === "string" && !ids.includes(value)) {
      ids.push(value);
    }
  }
  const vs = params["vs"];
  if (vs && typeof vs === "object" && vs !== null && "target" in vs && typeof (vs as { target: unknown }).target === "string") {
    const target = (vs as { target: string }).target;
    if (!ids.includes(target)) {
      ids.push(target);
    }
  }
  return ids;
}

/** Scope walk. For reach `"self"` this matches the old actor/target effect scan. */
export function collectEffects(state: WorldState, entityIds: readonly string[]): Collected[] {
  return collectHooks(state, entityIds);
}

function moverId(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

/** PF2e traits on the step. Generation tags are a different field and are not read here. */
function stepTraits(step: Step): string[] {
  const traits = step.params["traits"];
  return Array.isArray(traits) ? traits.map(String) : [];
}

/** Activity kind a `startActivity` step is about to commit. Other steps have none. */
function startedActivityKind(step: Step): string | undefined {
  if (step.kind !== "startActivity") {
    return undefined;
  }
  const kind = step.params["kind"];
  return typeof kind === "string" && kind.length > 0 ? kind : undefined;
}

function activityTraitsOf(kind: string): string[] | undefined {
  const def = getActivityRegistry<{ kind: string; traits?: string[] }>().get(kind);
  if (!def) {
    return undefined;
  }
  return def.traits ?? [];
}

function stepTargetId(step: Step): string | undefined {
  const direct = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const vs = step.params["vs"];
  const vsTarget =
    vs && typeof vs === "object" && vs !== null && "target" in vs && typeof (vs as { target: unknown }).target === "string"
      ? (vs as { target: string }).target
      : undefined;
  return direct ?? vsTarget;
}

function valueAt(root: unknown, path: string): unknown {
  let cursor: unknown = root;
  for (const part of path.split(".")) {
    if (cursor === null || typeof cursor !== "object") {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

function numericOrFlag(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  return value === true ? 1 : 0;
}

function bearerHasEffect(state: WorldState, bearerId: string, slug: string): boolean {
  const entity = state.entities[bearerId];
  if (entity && entity.kind !== "activity") {
    return entity.fields.effects.some((effect) => effect.slug === slug);
  }
  const map = state.maps[bearerId];
  return (map?.effects ?? []).some((effect) => effect.slug === slug);
}

function matchField(
  subject: unknown,
  spec: { path: string; gt?: number; eq?: number | boolean; present?: boolean; gtPath?: string; ltePath?: string },
): boolean {
  const value = valueAt(subject, spec.path);
  const compared = spec.present !== undefined || spec.eq !== undefined || spec.gt !== undefined;
  if (compared && !matchPresentEqGt(value, spec)) {
    return false;
  }
  if (spec.gtPath !== undefined) {
    const other = valueAt(subject, spec.gtPath);
    if (typeof other === "number" && !(typeof value === "number" && value > other)) {
      return false;
    }
  }
  if (spec.ltePath !== undefined) {
    const other = valueAt(subject, spec.ltePath);
    if (typeof other !== "number" || typeof value !== "number" || value > other) {
      return false;
    }
  }
  if (!compared && spec.gtPath === undefined && spec.ltePath === undefined) {
    return matchPresentEqGt(value, spec);
  }
  return true;
}

function matchPresentEqGt(
  value: unknown,
  spec: { gt?: number; eq?: number | boolean; ne?: number | boolean | string; present?: boolean },
): boolean {
  if (spec.present === true) {
    return value !== undefined && value !== false && value !== 0 && value !== null;
  }
  if (spec.present === false) {
    return value === undefined || value === false || value === 0 || value === null;
  }
  if (spec.eq !== undefined) {
    if (typeof spec.eq === "boolean") {
      return value === spec.eq || (spec.eq === false && (value === undefined || value === 0));
    }
    return numericOrFlag(value) === spec.eq;
  }
  if (spec.gt !== undefined) {
    return numericOrFlag(value) > spec.gt;
  }
  if (spec.ne !== undefined) {
    return value !== spec.ne;
  }
  return value !== undefined && value !== false && value !== null;
}

/** Distinct living sides in the encounter. A creature with no side is its own side. */
export function encounterSideCount(state: WorldState): number {
  const encounter = state.encounter;
  if (!encounter) {
    return 0;
  }
  const named = new Set<string>();
  let unique = 0;
  for (const id of encounter.order) {
    const entity = state.entities[id];
    if (!entity || !isCreature(entity) || hasTag(state, entity.id, "out-of-encounter")) {
      continue;
    }
    const side = entity.fields.side;
    if (!side) {
      unique += 1;
    } else {
      named.add(side);
    }
  }
  return named.size + unique;
}

export function whenMatches(
  when: HookWhen | undefined,
  args: {
    actor: string;
    appliesTo: string | readonly string[];
    step: Step;
    degree?: string;
    state?: WorldState;
    bearerId?: string;
  },
): boolean {
  if (!when) {
    return true;
  }
  const reached = typeof args.appliesTo === "string" ? [args.appliesTo] : args.appliesTo;
  if (when.self === "actor" && !reached.includes(args.actor)) {
    return false;
  }
  if (when.self === "target") {
    const target = stepTargetId(args.step);
    if (target === undefined || !reached.includes(target)) {
      return false;
    }
  }
  if (when.damageType !== undefined) {
    const type = args.step.params["type"];
    if (typeof type !== "string" || !typeMatches(when.damageType, type)) {
      return false;
    }
  }
  if (when.trait !== undefined) {
    if (!stepTraits(args.step).includes(when.trait)) {
      return false;
    }
  }
  if (when.withoutTrait !== undefined) {
    if (stepTraits(args.step).includes(when.withoutTrait)) {
      return false;
    }
  }
  if (when.degree !== undefined && args.degree !== undefined) {
    if (!when.degree.includes(args.degree as never)) {
      return false;
    }
  }
  if (when.attr && args.state) {
    const slug = when.attr.slug;
    let subjects = reached;
    if (when.self === "target") {
      const target = stepTargetId(args.step);
      subjects = target ? [target] : [];
    } else if (when.self === "actor") {
      subjects = [args.actor];
    }
    const hit = subjects.some((id) => {
      const entity = args.state!.entities[id];
      if (!entity) {
        return false;
      }
      if (when.attr!.present === true) {
        return hasAttribute(entity, slug);
      }
      if (when.attr!.present === false) {
        return !hasAttribute(entity, slug);
      }
      if (when.attr!.eq !== undefined) {
        if (typeof when.attr!.eq === "boolean") {
          return hasAttribute(entity, slug) === when.attr!.eq || (when.attr!.eq === false && !hasAttribute(entity, slug));
        }
        return attributeNumber(entity, slug) === when.attr!.eq;
      }
      if (when.attr!.gt !== undefined) {
        return attributeNumber(entity, slug) > when.attr!.gt;
      }
      return hasAttribute(entity, slug);
    });
    if (!hit) {
      return false;
    }
  }
  if (when.allyTrait !== undefined) {
    if (!args.state || !args.bearerId) {
      return false;
    }
    const mover = args.state.entities[moverId(args.step, args.actor)];
    const bearer = args.state.entities[args.bearerId];
    if (!mover || !bearer || mover.kind === "item" || mover.kind === "feature" || mover.kind === "activity") {
      return false;
    }
    if (bearer.kind === "item" || bearer.kind === "feature" || bearer.kind === "activity") {
      return false;
    }
    if (mover.id === bearer.id) {
      return false;
    }
    const side = mover.fields.side;
    if (!side || side !== bearer.fields.side) {
      return false;
    }
    // Creature traits only. `generationTags` is not a trait and must not match.
    if (!mover.fields.traits.includes(when.allyTrait)) {
      return false;
    }
  }
  if (when.adjacent === true) {
    if (!args.state || !args.bearerId) {
      return false;
    }
    const from = squareOf(args.state.entities[moverId(args.step, args.actor)]);
    const to = squareOf(args.state.entities[args.bearerId]);
    if (!from || !to || from.mapId !== to.mapId) {
      return false;
    }
    const grid = args.state.maps[from.mapId]?.grid;
    if (!grid) {
      return false;
    }
    const feet = gridDistanceFt(from, to);
    if (feet <= 0 || feet > 5) {
      return false;
    }
  }
  const fieldChecks = [...(when.field ? [when.field] : []), ...(when.fields ?? [])];
  if (fieldChecks.length > 0) {
    if (!args.state) {
      return false;
    }
    const subjectId = when.self === "target" ? stepTargetId(args.step) : moverId(args.step, args.actor);
    const subject = subjectId ? args.state.entities[subjectId] : undefined;
    if (!subject || fieldChecks.some((spec) => !matchField(subject, spec))) {
      return false;
    }
  }
  if (when.effect) {
    if (!args.state || !args.bearerId) {
      return false;
    }
    const present = bearerHasEffect(args.state, args.bearerId, when.effect.slug);
    if ((when.effect.present !== false) !== present) {
      return false;
    }
  }
  const paramChecks = [...(when.param ? [when.param] : []), ...(when.params ?? [])];
  for (const spec of paramChecks) {
    if (!matchPresentEqGt(args.step.params[spec.name], spec)) {
      return false;
    }
  }
  if (when.encounterSides) {
    if (!args.state) {
      return false;
    }
    const n = encounterSideCount(args.state);
    if (when.encounterSides.lte !== undefined && n > when.encounterSides.lte) {
      return false;
    }
    if (when.encounterSides.eq !== undefined && n !== when.encounterSides.eq) {
      return false;
    }
  }
  if (when.activityTraits !== undefined || when.notActivityKinds !== undefined) {
    const kind = startedActivityKind(args.step);
    if (kind === undefined) {
      return false;
    }
    if (when.notActivityKinds?.includes(kind)) {
      return false;
    }
    if (when.activityTraits !== undefined && when.activityTraits.length > 0) {
      const traits = activityTraitsOf(kind);
      if (traits === undefined || !when.activityTraits.every((trait) => traits.includes(trait))) {
        return false;
      }
    }
  }
  return true;
}

export function hookMatchesStep(on: string, stepKind: string): boolean {
  return on === stepKind;
}

/** Record collected hooks for this step. Call only while a tracer is attached. */
export function traceCollected(trace: Trace, state: WorldState, actor: string, step: Step): void {
  const collected = collectEffects(state, involvedIds(step, actor));
  for (const item of collected) {
    const on = "on" in item.hook && typeof item.hook.on === "string" ? item.hook.on : undefined;
    const timingAt = item.hook.kind === "timing" ? item.hook.at : undefined;
    let gate = true;
    if (on !== undefined && on !== step.kind) {
      gate = false;
    }
    if (timingAt === "turnStart") {
      gate = step.kind === "turnStart";
    } else if (timingAt === "turnEnd") {
      gate = step.kind === "turnEnd";
    } else if (timingAt === "expire") {
      gate = step.kind === "expireEffects";
    }
    const when = "when" in item.hook ? item.hook.when : undefined;
    const matched = gate && whenMatches(when, { actor, appliesTo: item.appliesToAll, step, state, bearerId: item.entityId });
    const source = item.bearer.kind === "map" ? item.effect.slug : item.entityId;
    trace.record({
      kind: "hook",
      matched,
      source,
      hook: item.hook.kind,
      ...(item.hook.reach ? { reach: item.hook.reach } : {}),
      step: step.kind,
    });
  }
}

export function matchingHooks<K extends Hook["kind"]>(
  collected: readonly Collected[],
  kind: K,
  step: Step,
  actor: string,
  state?: WorldState,
): Collected<Extract<Hook, { kind: K }>>[] {
  const out: Collected<Extract<Hook, { kind: K }>>[] = [];
  for (const item of collected) {
    if (item.hook.kind !== kind) {
      continue;
    }
    const hook = item.hook as Extract<Hook, { kind: K }>;
    if ("on" in hook && typeof hook.on === "string" && !hookMatchesStep(hook.on, step.kind)) {
      continue;
    }
    const when = "when" in hook ? hook.when : undefined;
    if (!whenMatches(when, { actor, appliesTo: item.appliesToAll, step, state, bearerId: item.entityId })) {
      continue;
    }
    out.push({
      entityId: item.entityId,
      bearer: item.bearer,
      appliesTo: item.appliesTo,
      appliesToAll: item.appliesToAll,
      effect: item.effect,
      hook,
      hookIndex: item.hookIndex,
    });
  }
  return out;
}

/**
 * True when a `tag` hook that reaches this entity matches. The tag is not stored.
 * World-root rules contribute one while the attribute they name is present.
 */
/** Participation `tag` hooks only. A generation tag of the same string does not count. */
export function hasTag(state: WorldState, entityId: string, tag: string): boolean {
  if (!state.entities[entityId]) {
    return false;
  }
  const step: Step = { kind: "move", params: { who: entityId, target: entityId } };
  return matchingHooks(collectEffects(state, [entityId]), "tag", step, entityId, state).some((item) => item.hook.tag === tag);
}

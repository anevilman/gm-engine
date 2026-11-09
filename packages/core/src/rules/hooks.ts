import { attributeNumber, hasAttribute } from "../location.ts";
import type { Hook, HookWhen, Step, WorldState } from "../types.ts";
import { typeMatches } from "./damage-type.ts";
import { gridDistanceFt, squareOf } from "./grid.ts";
import { collectHooks, type Collected } from "./scope.ts";

export type { Collected } from "./scope.ts";
export type { FortuneMode } from "./before/rollTwice.beforeop.ts";
export { fortuneMode } from "./before/rollTwice.beforeop.ts";
export type { IwrInput } from "./before/iwr.beforeop.ts";
export { applyIwr, fieldsIwr, iwrFromHook, mergeIwr } from "./before/iwr.beforeop.ts";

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
    const direct = typeof args.step.params["target"] === "string" ? args.step.params["target"] : undefined;
    const vs = args.step.params["vs"];
    const vsTarget =
      vs && typeof vs === "object" && vs !== null && "target" in vs && typeof (vs as { target: unknown }).target === "string"
        ? (vs as { target: string }).target
        : undefined;
    const target = direct ?? vsTarget;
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
    const traits = args.step.params["traits"];
    const list = Array.isArray(traits) ? traits.map(String) : [];
    if (!list.includes(when.trait)) {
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
    const hit = reached.some((id) => {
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
  return true;
}

export function hookMatchesStep(on: string, stepKind: string): boolean {
  return on === stepKind;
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
    if ("on" in hook && !hookMatchesStep(hook.on, step.kind)) {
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

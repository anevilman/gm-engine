import { isCreature } from "../location.ts";
import { PHYSICAL_DAMAGE_TYPES, type BeforeOp, type CreatureEntity, type EffectInstance, type Hook, type HookWhen, type Step, type WorldState } from "../types.ts";

export interface Collected<T extends Hook = Hook> {
  entityId: string;
  effect: EffectInstance;
  hook: T;
}

export function typeMatches(filter: string, damageType: string): boolean {
  if (filter === damageType) {
    return true;
  }
  if (filter === "physical") {
    return (PHYSICAL_DAMAGE_TYPES as readonly string[]).includes(damageType);
  }
  return false;
}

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

export function collectEffects(state: WorldState, entityIds: readonly string[]): Collected[] {
  const out: Collected[] = [];
  for (const id of entityIds) {
    const entity = state.entities[id];
    if (!entity || !isCreature(entity)) {
      continue;
    }
    for (const effect of entity.fields.effects) {
      for (const hook of effect.hooks) {
        out.push({ entityId: id, effect, hook });
      }
    }
  }
  return out;
}

export function whenMatches(
  when: HookWhen | undefined,
  args: { actor: string; bearer: string; step: Step; degree?: string },
): boolean {
  if (!when) {
    return true;
  }
  if (when.self === "actor" && args.bearer !== args.actor) {
    return false;
  }
  if (when.self === "target") {
    const target = typeof args.step.params["target"] === "string" ? args.step.params["target"] : undefined;
    if (args.bearer !== target) {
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
  return true;
}

export function matchingHooks<K extends Hook["kind"]>(
  collected: readonly Collected[],
  kind: K,
  step: Step,
  actor: string,
): Collected<Extract<Hook, { kind: K }>>[] {
  const out: Collected<Extract<Hook, { kind: K }>>[] = [];
  for (const item of collected) {
    if (item.hook.kind !== kind) {
      continue;
    }
    const hook = item.hook as Extract<Hook, { kind: K }>;
    if ("on" in hook && hook.on !== step.kind) {
      continue;
    }
    const when = "when" in hook ? hook.when : undefined;
    if (!whenMatches(when, { actor, bearer: item.entityId, step })) {
      continue;
    }
    out.push({ entityId: item.entityId, effect: item.effect, hook });
  }
  return out;
}

export interface IwrInput {
  immunities: string[];
  weaknesses: { type: string; value: number }[];
  resistances: { type: string; value: number }[];
}

export function fieldsIwr(entity: CreatureEntity): IwrInput {
  return {
    immunities: entity.fields.immunities,
    weaknesses: entity.fields.weaknesses,
    resistances: entity.fields.resistances,
  };
}

export function mergeIwr(parts: IwrInput[]): IwrInput {
  const immunities: string[] = [];
  const weaknesses: { type: string; value: number }[] = [];
  const resistances: { type: string; value: number }[] = [];
  for (const part of parts) {
    for (const item of part.immunities) {
      if (!immunities.includes(item)) {
        immunities.push(item);
      }
    }
    weaknesses.push(...part.weaknesses);
    resistances.push(...part.resistances);
  }
  return { immunities, weaknesses, resistances };
}

export function applyIwr(
  amount: number,
  damageType: string,
  iwr: IwrInput,
): { amount: number; immune: boolean } {
  if (iwr.immunities.some((item) => typeMatches(item, damageType))) {
    return { amount: 0, immune: true };
  }
  let next = amount;
  for (const weak of iwr.weaknesses) {
    if (typeMatches(weak.type, damageType)) {
      next += weak.value;
    }
  }
  for (const resist of iwr.resistances) {
    if (typeMatches(resist.type, damageType)) {
      next = Math.max(0, next - resist.value);
    }
  }
  return { amount: next, immune: false };
}

export function iwrFromHook(op: Extract<BeforeOp, { op: "iwr" }>): IwrInput {
  return {
    immunities: op.immunity ?? [],
    weaknesses: op.weakness ?? [],
    resistances: op.resistance ?? [],
  };
}

export type FortuneMode = "once" | "higher" | "lower";

export function fortuneMode(hooks: readonly Collected<Extract<Hook, { kind: "before" }>>[]): FortuneMode {
  let fortune = false;
  let misfortune = false;
  for (const item of hooks) {
    if (item.hook.op.op !== "rollTwice") {
      continue;
    }
    if (item.hook.op.tag === "fortune") {
      fortune = true;
    }
    if (item.hook.op.tag === "misfortune") {
      misfortune = true;
    }
  }
  if (fortune && misfortune) {
    return "once";
  }
  if (fortune) {
    return "higher";
  }
  if (misfortune) {
    return "lower";
  }
  return "once";
}

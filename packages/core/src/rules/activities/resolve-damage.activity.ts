import type { ActivityView, RunResult } from "../activity-def.ts";
import { defineActivity } from "../activity-def.ts";
import { applyDamage, applyImmunity, applyResistance, applyWeakness } from "../step-builders.ts";

function damageType(a: ActivityView): string {
  if (typeof a.damageType === "string" && a.damageType.length > 0) {
    return a.damageType;
  }
  return "untyped";
}

function rawAmount(a: ActivityView): number {
  return typeof a.amount === "number" ? a.amount : 0;
}

function flags(a: ActivityView): { nonlethal?: boolean; crit?: boolean; traits?: string[] } {
  const extra: { nonlethal?: boolean; crit?: boolean; traits?: string[] } = {};
  if (a.nonlethal === true) {
    extra.nonlethal = true;
  }
  if (a.crit === true) {
    extra.crit = true;
  }
  if (Array.isArray(a.traits)) {
    extra.traits = a.traits;
  }
  return extra;
}

/**
 * One damage instance: immunity, then weakness, then resistance, then HP.
 * `reduceDamage` before-hooks run on the final `applyDamage`, after resistance.
 * Immunity that negates the instance does not run the later steps.
 */
export default defineActivity({
  kind: "resolve-damage",
  cost: { free: true },
  run(a, step): RunResult | undefined {
    const target = a.target ?? a.actor;
    const type = damageType(a);
    const raw = rawAmount(a);
    const immune = a.applyImmunity?.immune === true;
    switch (step) {
      case 0:
        return { do: [applyImmunity(target, raw, { type })], next: 1 };
      case 1:
        if (immune) {
          return { done: true };
        }
        return { do: [applyWeakness(target, raw, { type })], next: 2 };
      case 2:
        if (immune) {
          return { done: true };
        }
        return { do: [applyResistance(target, a.applyWeakness?.amount ?? raw, { type })], next: 3 };
      case 3:
        if (immune) {
          return { done: true };
        }
        return {
          do: [
            applyDamage(target, a.applyResistance?.amount ?? a.applyWeakness?.amount ?? raw, {
              type,
              raw,
              routed: true,
              ...flags(a),
            }),
          ],
          done: true,
        };
      default:
        return { done: true };
    }
  },
});

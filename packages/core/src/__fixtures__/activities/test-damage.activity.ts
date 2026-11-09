import { defineActivity } from "../../rules/activity-def.ts";
import { applyDamage, rollDamage } from "../../rules/step-builders.ts";

/** Internal activity so `/damage` shares the reaction path (Shield Block on rollDamage). */
export default defineActivity({
  kind: "test-damage",
  cost: { free: true },
  run(a, step) {
    const target = a.target ?? a.actor;
    const type = typeof a.damageType === "string" ? a.damageType : "untyped";
    const formula = typeof a.formula === "string" ? a.formula : undefined;
    const amount = typeof a.amount === "number" ? a.amount : undefined;
    const nonlethal = a.nonlethal === true;
    switch (step) {
      case 0:
        if (formula !== undefined) {
          return { do: [rollDamage(target, formula, { type, nonlethal })], next: 1 };
        }
        return {
          do: [{ kind: "rollDamage", params: { target, amount: amount ?? 0, type, ...(nonlethal ? { nonlethal: true } : {}) } }],
          next: 1,
        };
      case 1: {
        const total = (a.rollDamage as { total?: number } | undefined)?.total ?? amount ?? 0;
        return { do: [applyDamage(target, total, { type, nonlethal })], done: true };
      }
      default:
        return { done: true };
    }
  },
});

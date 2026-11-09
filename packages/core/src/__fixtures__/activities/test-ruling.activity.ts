import { defineActivity } from "../../rules/activity-def.ts";
import { needsDecision } from "../../rules/step-builders.ts";
import { catalogEffectSlugs } from "../test-content.ts";

export default defineActivity({
  kind: "test-ruling",
  cost: { free: true },
  run(_a, step) {
    if (step === 0) {
      return {
        do: [
          needsDecision({
            prompt: "GM ruling: pick an outcome for this test action.",
            rulesText: "M3 fixture. Answer with offered options or step atoms.",
            allowed: ["rollDamage", "heal", "addEffect", "removeEffect"],
            bounds: { maxDamageDice: 4, effectSlugs: catalogEffectSlugs(), maxHeal: 50 },
            decider: { kind: "gm" },
          }),
        ],
        next: 1,
      };
    }
    return { done: true };
  },
});

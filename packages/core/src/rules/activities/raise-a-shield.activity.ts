import { defineActivity } from "../activity-def.ts";
import { addEffect, spendActions } from "../step-builders.ts";
import { RAISE_A_SHIELD } from "../core/raise-a-shield.ts";

export default defineActivity({
  kind: "raise-a-shield",
  cost: { actions: 1 },
  requirements: (q) => (q.hasShield() ? true : "no shield"),
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1:
        return { do: [addEffect(a.actor, RAISE_A_SHIELD)], done: true };
      default:
        return { done: true };
    }
  },
});

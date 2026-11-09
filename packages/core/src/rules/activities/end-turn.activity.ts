import { defineActivity } from "../activity-def.ts";
import { expireEffects, startActivity, turnEnd } from "../step-builders.ts";

export default defineActivity({
  kind: "end-turn",
  cost: { free: true },
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [turnEnd(a.actor)], next: 1 };
      case 1:
        return { do: [expireEffects(a.actor, "turnEnd")], next: 2 };
      case 2: {
        const order = a.encounterOrder;
        if (!Array.isArray(order) || order.length === 0) {
          return { done: true };
        }
        const ids = order.map(String);
        const idx = ids.indexOf(a.actor);
        const next = ids[(idx >= 0 ? idx + 1 : 0) % ids.length];
        if (!next || next === a.actor) {
          return { do: [startActivity("start-turn", { actor: next ?? a.actor })], done: true };
        }
        return { do: [startActivity("start-turn", { actor: next })], done: true };
      }
      default:
        return { done: true };
    }
  },
});

import { defineActivity } from "../activity-def.ts";
import { expireEffects, startActivity, turnEnd } from "../step-builders.ts";

export default defineActivity({
  kind: "end-turn",
  cost: { free: true },
  offer: true,
  turnBound: true,
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [turnEnd(a.actor)], next: 1 };
      case 1:
        return { do: [expireEffects(a.actor, "turnEnd")], next: 2 };
      case 2:
        return { do: [startActivity("start-turn", { actor: "$next" })], done: true };
      default:
        return { done: true };
    }
  },
});

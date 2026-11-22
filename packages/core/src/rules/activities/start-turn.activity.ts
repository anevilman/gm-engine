import { defineActivity } from "../activity-def.ts";
import { expireEffects, resetActions, turnStart } from "../step-builders.ts";

export default defineActivity({
  kind: "start-turn",
  cost: { free: true },
  turnBound: true,
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [turnStart(a.actor)], next: 1 };
      case 1:
        return { do: [expireEffects(a.actor, "turnStart")], next: 2 };
      case 2:
        return { do: [resetActions(a.actor)], done: true };
      default:
        return { done: true };
    }
  },
});

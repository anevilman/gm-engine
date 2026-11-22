import { hasAttribute } from "../../location.ts";
import { defineActivity } from "../activity-def.ts";
import { setAttribute, spendActions } from "../step-builders.ts";

export default defineActivity({
  kind: "stand",
  cost: { actions: 1 },
  traits: ["move"],
  requirements(q) {
    return hasAttribute(q.actor, "prone") ? true : "not prone";
  },
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1:
        return { do: [setAttribute(a.actor, "prone", false)], done: true };
      default:
        return { done: true };
    }
  },
});

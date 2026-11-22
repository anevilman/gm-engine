import { hasAttribute } from "../../location.ts";
import { defineActivity } from "../activity-def.ts";
import { setAttribute, spendActions } from "../step-builders.ts";

export default defineActivity({
  kind: "drop-prone",
  cost: { actions: 1 },
  traits: ["move"],
  requirements(q) {
    return hasAttribute(q.actor, "prone") ? "already prone" : true;
  },
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1:
        return { do: [setAttribute(a.actor, "prone", true)], done: true };
      default:
        return { done: true };
    }
  },
});

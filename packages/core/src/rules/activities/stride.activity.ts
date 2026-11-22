import { hasAttribute } from "../../location.ts";
import { defineActivity } from "../activity-def.ts";
import { move, spendActions } from "../step-builders.ts";

export default defineActivity({
  kind: "stride",
  cost: { actions: 1 },
  traits: ["move"],
  targets: { min: 1, max: 1, kind: "square" },
  requirements(q) {
    if (hasAttribute(q.actor, "prone")) {
      return "prone";
    }
    const x = q.params?.["x"];
    const y = q.params?.["y"];
    if (typeof x !== "number" || typeof y !== "number") {
      return "stride needs a destination square";
    }
    return true;
  },
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [spendActions(a.actor, 1)], next: 1 };
      case 1:
        return {
          do: [move(a.actor, { mode: "stride", traits: ["move"], to: { x: Number(a.x), y: Number(a.y) } })],
          done: true,
        };
      default:
        return { done: true };
    }
  },
});

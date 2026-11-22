import { hasAttribute } from "../../location.ts";
import { defineActivity, type ActivityView } from "../activity-def.ts";
import { adjustAttribute, savingThrow } from "../step-builders.ts";

function deltaFor(degree: string | undefined): number {
  if (degree === "critSuccess") {
    return -2;
  }
  if (degree === "success") {
    return -1;
  }
  if (degree === "critFailure") {
    return 2;
  }
  return 1;
}

function dyingValue(a: ActivityView): number {
  return typeof a.dying === "number" ? a.dying : 0;
}

export default defineActivity({
  kind: "recovery-check",
  cost: { free: true },
  turnBound: true,
  requirements(q) {
    return hasAttribute(q.actor, "dying") ? true : "not dying";
  },
  run(a, step) {
    const dying = dyingValue(a);
    const dc = typeof a.dc === "number" ? a.dc : 10 + dying;
    switch (step) {
      case 0:
        return { do: [savingThrow(a.actor, { stat: "flat", dc, label: "recovery" })], next: 1 };
      case 1: {
        const delta = deltaFor(a.savingThrow?.degree);
        if (dying + delta <= 0) {
          return {
            do: [adjustAttribute(a.actor, "dying", -dying), adjustAttribute(a.actor, "wounded", 1)],
            done: true,
          };
        }
        return { do: [adjustAttribute(a.actor, "dying", delta)], done: true };
      }
      default:
        return { done: true };
    }
  },
});

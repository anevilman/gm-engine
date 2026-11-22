import { defineActivity } from "../../rules/activity-def.ts";
import { startActivity } from "../../rules/step-builders.ts";

/** Test-only parent that starts `test-shift` as a child. The child is the move-trait activity. */
export default defineActivity({
  kind: "test-move-child",
  cost: { actions: 1 },
  traits: ["concentrate"],
  run(a, step) {
    if (step === 0) {
      return { do: [startActivity("test-shift", { actor: a.actor })], next: 1 };
    }
    return { done: true };
  },
});

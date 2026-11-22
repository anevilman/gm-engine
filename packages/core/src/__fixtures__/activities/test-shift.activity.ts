import { defineActivity } from "../../rules/activity-def.ts";

/** Test-only move-trait activity with no movement of its own. Proves the forbid hook is not special-cased to Stride or Step. */
export default defineActivity({
  kind: "test-shift",
  cost: { actions: 1 },
  traits: ["move"],
  run() {
    return { done: true };
  },
});

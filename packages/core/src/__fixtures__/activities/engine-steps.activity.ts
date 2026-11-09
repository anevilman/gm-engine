import { defineActivity } from "../../rules/activity-def.ts";

/** Internal: addEffect / removeEffect / turn commands pre-queue steps and mark done. */
export default defineActivity({
  kind: "engine-steps",
  cost: { free: true },
  run() {
    return { done: true };
  },
});

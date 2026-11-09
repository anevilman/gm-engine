import { defineActivity } from "../../rules/activity-def.ts";
import { heal, startActivity } from "../../rules/step-builders.ts";

/**
 * Test-only limit fixture. `count` (default 201) zero-heals exceed the step
 * cap. `mode: "nest"` starts another of itself until child depth exceeds the cap.
 */
export default defineActivity({
  kind: "test-limit",
  cost: { free: true },
  run(a, step) {
    if (a.mode === "nest") {
      if (step === 0) {
        return {
          do: [startActivity("test-limit", { actor: a.actor, parent: a.id, params: { mode: "nest" } })],
          next: 1,
        };
      }
      return { done: true };
    }
    if (step !== 0) {
      return { done: true };
    }
    const raw = (a as { count?: unknown }).count;
    const count = typeof raw === "number" && raw > 0 ? raw : 201;
    return { do: Array.from({ length: count }, () => heal(a.actor, 0)), done: true };
  },
});

import { defineActivity } from "../../rules/activity-def.ts";
import { adjustActivity, needsDecision } from "../../rules/step-builders.ts";

/** Test-only child: writes the parent's `cancelled` or `targets` via `$parent` before the parent runs again. */
export default defineActivity({
  kind: "test-child",
  cost: { free: true },
  run(a, step) {
    const mode = typeof a.mode === "string" ? a.mode : "cancel";
    if (step === 0) {
      const write =
        mode === "redirect"
          ? adjustActivity(
              "$parent",
              "targets",
              "set",
              Array.isArray(a.redirectTo) ? a.redirectTo : typeof a.redirectTo === "string" ? [a.redirectTo] : [],
            )
          : adjustActivity("$parent", "cancelled", "set", true);
      return {
        do: [
          needsDecision({
            prompt: "Child running",
            allowed: ["adjustActivity"],
            options: [{ id: "go", label: "Continue", steps: [] }],
            decider: { kind: "gm" },
          }),
          write,
        ],
        next: 1,
      };
    }
    return { done: true };
  },
});

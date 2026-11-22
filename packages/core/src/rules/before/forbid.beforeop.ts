import type { Step, WorldState } from "../../types.ts";
import { defineBeforeOp } from "../beforeop-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";

/** The `startActivity` step that would commit `kind` for `actor`. */
export function activityStartStep(kind: string, actor: string, targets: readonly string[] = []): Step {
  return { kind: "startActivity", params: { kind, actor, targets: [...targets] } };
}

/**
 * First matching `forbid` before-hook, in scope-walk order.
 * `undefined` means the step is allowed. Nothing is written.
 */
export function forbidReason(state: WorldState, actor: string, step: Step): string | undefined {
  const collected = collectEffects(state, involvedIds(step, actor));
  const befores = matchingHooks(collected, "before", step, actor, state);
  for (const item of befores) {
    if (item.hook.op.op === "forbid") {
      return item.hook.op.reason;
    }
  }
  return undefined;
}

export default defineBeforeOp({ kind: "forbid" });

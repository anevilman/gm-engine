import type { Session } from "../../draft.ts";
import type { PendingAction, Step, StepKind } from "../../types.ts";
import { defineStep, type StepRunCtx } from "../step-def.ts";
import { catalogEffectSlugs } from "../test-content.ts";

export function pauseFromNeedsDecision(session: Session, step: Step): NonNullable<PendingAction["paused"]> {
  const params = step.params;
  const allowed = Array.isArray(params["allowed"]) ? (params["allowed"] as StepKind[]) : (catalogEffectSlugs() as unknown as StepKind[]);
  const decider = (params["decider"] as { kind: "gm" } | { kind: "controller"; entity: string } | undefined) ?? { kind: "gm" as const };
  return {
    stepId: step.id,
    decision: {
      id: session.nextDecisionId(),
      prompt: String(params["prompt"] ?? "Decision needed"),
      rulesText: typeof params["rulesText"] === "string" ? params["rulesText"] : undefined,
      context: params["context"] ?? { stepId: step.id },
      allowed: allowed.length > 0 ? allowed : ["rollDamage", "heal", "addEffect", "removeEffect"],
      options: Array.isArray(params["options"]) ? (params["options"] as never) : undefined,
      bounds: typeof params["bounds"] === "object" && params["bounds"] !== null ? (params["bounds"] as Record<string, unknown>) : undefined,
      decider,
    },
  };
}

export default defineStep({
  kind: "needsDecision",
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => ({
    ok: true,
    type: "stepResolved",
    payload: { kind: "stepResolved", step: ctx.step },
    perceiverIds: [ctx.actor],
    actorEntityId: ctx.actor,
  }),
});

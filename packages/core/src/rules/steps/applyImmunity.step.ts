import { z } from "zod";
import type { Step, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { resolveIwrKind } from "../iwr-resolve.ts";
import { defineStep, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  return target ?? (typeof step.params["who"] === "string" ? step.params["who"] : actor);
}

export const ApplyImmunityOutput = z
  .object({
    immune: z.boolean(),
    amount: z.number(),
    value: z.number(),
    delta: z.number(),
  })
  .passthrough();

export default defineStep({
  kind: "applyImmunity",
  output: ApplyImmunityOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const resolved = resolveIwrKind(ctx.session, ctx.actor, ctx.step, "immunity");
    return {
      ok: true,
      type: resolved.type,
      payload: resolved.payload,
      output: resolved.output,
      perceiverIds: [resolved.target],
      actorEntityId: resolved.target,
    };
  },
});

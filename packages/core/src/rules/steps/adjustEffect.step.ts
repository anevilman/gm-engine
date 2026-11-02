import type { Step, WorldState } from "../../types.ts";
import { bearerExists } from "../actors.ts";
import { applyAdjustEffect } from "../effects.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";

export default defineStep({
  kind: "adjustEffect",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => {
    const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
    if (!target) {
      if (!bearerExists(state, actor)) {
        return { ok: false, why: `no creature ${actor}` };
      }
      return { ok: true };
    }
    if (!bearerExists(state, target)) {
      return { ok: false, why: `no creature ${target}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const who = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const effectId = typeof ctx.step.params["effectId"] === "string" ? ctx.step.params["effectId"] : undefined;
    const slug = typeof ctx.step.params["slug"] === "string" ? ctx.step.params["slug"] : undefined;
    const by = Number(ctx.step.params["by"] ?? 0);
    const adjusted = applyAdjustEffect(ctx.writer, who, { effectId, slug }, by);
    if (!adjusted.ok) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", step: ctx.step, why: adjusted.detail },
        output: { ok: true as const },
        perceiverIds: [who],
        actorEntityId: who,
      };
    }
    return {
      ok: true,
      type: adjusted.type,
      payload: adjusted.payload,
      output: { ok: true as const },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

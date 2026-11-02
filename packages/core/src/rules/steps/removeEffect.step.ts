import type { Step, WorldState } from "../../types.ts";
import { bearerExists } from "../actors.ts";
import { applyRemoveEffect } from "../effects.ts";
import { DefaultStepOutput, defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "removeEffect",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => {
    const id = idOf(step, actor);
    if (!bearerExists(state, id)) {
      return { ok: false, why: `no creature ${id}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const effectId = typeof ctx.step.params["effectId"] === "string" ? ctx.step.params["effectId"] : undefined;
    const slug = typeof ctx.step.params["slug"] === "string" ? ctx.step.params["slug"] : undefined;
    const reason = ctx.step.params["reason"] === "expired" || ctx.step.params["reason"] === "hook" ? ctx.step.params["reason"] : "command";
    const removed = applyRemoveEffect(ctx.writer, target, { effectId, slug }, reason);
    if (!removed.ok) {
      if (reason === "expired" || reason === "hook") {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", step: ctx.step, why: removed.detail },
          output: { ok: true as const },
          perceiverIds: [target],
          actorEntityId: target,
        };
      }
      return rejectHalt(removed.reason ?? "unknownRef", removed.detail);
    }
    return {
      ok: true,
      type: removed.type,
      payload: removed.payload,
      output: { ok: true as const },
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

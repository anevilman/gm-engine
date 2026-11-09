import { hasAttribute } from "../../location.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "leaveInitiative",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => {
    if (!state.entities[idOf(step, actor)]) {
      return { ok: false, why: `unknown entity ${idOf(step, actor)}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const entity = ctx.writer.working.entities[target];
    if (!entity || !("fields" in entity) || !hasAttribute(entity, "dead")) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "not dead", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const encounter = ctx.writer.working.encounter;
    if (!encounter) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "no encounter", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const idx = encounter.order.indexOf(target);
    if (idx === -1) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "not in initiative", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const order = encounter.order.filter((id) => id !== target);
    if (order.length === 0) {
      ctx.writer.set(["encounter"], null);
    } else {
      let turnIndex = encounter.turnIndex - (idx < encounter.turnIndex ? 1 : 0);
      if (turnIndex >= order.length || turnIndex < 0) {
        turnIndex = 0;
      }
      ctx.writer.set(["encounter", "order"], order);
      ctx.writer.set(["encounter", "turnIndex"], turnIndex);
    }
    return {
      ok: true,
      type: "leftInitiative",
      payload: { kind: "leftInitiative", target },
      output: { ok: true as const },
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

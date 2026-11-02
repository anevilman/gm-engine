import type { Step, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { startDying } from "../consequences.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "startDying",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    startDying(ctx.session, target, ctx.step.params["crit"] === true);
    return {
      ok: true,
      type: "stepResolved",
      payload: { kind: "stepResolved", step: ctx.step },
      output: { ok: true as const },
      perceiverIds: [target],
      actorEntityId: target,
      emitted: true,
    };
  },
});

import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import { requireCreature } from "../actors.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  const target = typeof step.params["target"] === "string" ? step.params["target"] : who;
  return target;
}

export default defineStep({
  kind: "turnStart",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const who = idOf(ctx.step, ctx.actor);
    return {
      ok: true,
      type: "turnStarted",
      payload: { kind: "turnStarted", actor: who },
      output: { ok: true as const },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

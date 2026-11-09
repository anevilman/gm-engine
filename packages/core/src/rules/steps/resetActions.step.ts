import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import { requireCreature } from "../actors.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return typeof step.params["target"] === "string" ? step.params["target"] : who;
}

export default defineStep({
  kind: "resetActions",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const who = idOf(ctx.step, ctx.actor);
    ctx.writer.engineSet(who, "fields.actions", { left: 3, reaction: true }, "actions pinned, turn reset skipped");
    ctx.writer.engineSet(who, "fields.attacksThisTurn", 0, "attacks this turn pinned, not reset");
    return {
      ok: true,
      type: "actionsReset",
      payload: { kind: "actionsReset", actor: who },
      output: { ok: true as const },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

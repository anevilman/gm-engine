import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export default defineStep({
  kind: "countAttack",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const who = idOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, who);
    const count = entity?.fields.attacksThisTurn ?? 0;
    const next = count + 1;
    ctx.writer.engineSet(who, "fields.attacksThisTurn", next, "attacks this turn pinned, count not increased");
    return {
      ok: true,
      type: "attackCounted",
      payload: { kind: "attackCounted", who, attacksThisTurn: next },
      output: { ok: true as const, attacksThisTurn: next },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

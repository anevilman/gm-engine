import type { Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { creatureActions } from "../effects.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export default defineStep({
  kind: "spendActions",
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, whoOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const who = whoOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, who);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown entity ${who}`);
    }
    const n = Number(ctx.step.params["n"] ?? 0);
    if (!Number.isInteger(n) || n < 0) {
      return rejectHalt("schema", "spendActions n must be a non-negative integer");
    }
    const actions = creatureActions(entity);
    if (actions.left < n) {
      return rejectHalt("noActions", `${who} has ${actions.left} action(s) left, need ${n}`);
    }
    ctx.writer.engineSet(who, "fields.actions", { left: actions.left - n, reaction: actions.reaction }, "actions pinned, spend skipped");
    return {
      ok: true,
      type: "actionSpent",
      payload: { kind: "actionSpent", actor: who, cost: n },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

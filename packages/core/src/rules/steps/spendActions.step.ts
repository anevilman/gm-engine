import { z } from "zod";
import type { Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { creatureActions } from "../effects.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export const SpendActionsOutput = z
  .object({
    spent: z.number(),
    left: z.number(),
  })
  .passthrough();

export default defineStep({
  kind: "spendActions",
  output: SpendActionsOutput,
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
    const left = actions.left - n;
    ctx.writer.engineSet(who, "fields.actions", { left, reaction: actions.reaction }, "actions pinned, spend skipped");
    const output = { spent: n, left };
    return {
      ok: true,
      type: "actionSpent",
      payload: { kind: "actionSpent", actor: who, cost: n, output },
      output,
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

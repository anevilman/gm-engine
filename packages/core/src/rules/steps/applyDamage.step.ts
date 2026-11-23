import { z } from "zod";
import type { Step, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { applyDamage as writeDamage } from "../damage.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export const ApplyDamageOutput = z
  .object({
    applied: z.number(),
    skipped: z.boolean(),
    crit: z.boolean().optional(),
    nonlethal: z.boolean().optional(),
  })
  .passthrough();

export default defineStep({
  kind: "applyDamage",
  output: ApplyDamageOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const amount = Number(ctx.step.params["amount"] ?? 0);
    const type = typeof ctx.step.params["type"] === "string" ? ctx.step.params["type"] : undefined;
    const nonlethal = ctx.step.params["nonlethal"] === true;
    const crit = ctx.step.params["crit"] === true;
    const raw = typeof ctx.step.params["raw"] === "number" ? ctx.step.params["raw"] : amount;
    const afterIwr = typeof ctx.step.params["afterIwr"] === "number" ? ctx.step.params["afterIwr"] : amount;
    const applied = writeDamage(ctx.writer, target, { amount, type, nonlethal, crit });
    if ("ok" in applied) {
      return rejectHalt("unknownRef", applied.detail);
    }
    const skipped = ctx.writer.skipped.some((item) => item.path.includes("hp"));
    const output = { applied: applied.amount, skipped, crit, nonlethal };
    const payload: Record<string, unknown> = {
      kind: "damageDealt",
      target,
      raw,
      afterIwr,
      crit,
      amount: applied.amount,
      output,
    };
    if (type !== undefined) {
      payload["type"] = type;
    }
    if (nonlethal) {
      payload["nonlethal"] = true;
    }
    return {
      ok: true,
      type: "damageDealt",
      payload,
      output,
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

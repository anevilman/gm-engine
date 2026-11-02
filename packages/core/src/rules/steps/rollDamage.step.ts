import { z } from "zod";
import type { Step, StepAtom, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { parseFormula, rollTerms } from "../dice.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export const RollDamageOutput = z
  .object({
    total: z.number(),
    instances: z.array(z.object({ type: z.string(), amount: z.number() }).passthrough()),
  })
  .passthrough();

export default defineStep({
  kind: "rollDamage",
  output: RollDamageOutput,
  validate: (atom: StepAtom, bounds?: Record<string, unknown>) => {
    const formula = atom.params["formula"];
    const maxDice = bounds?.["maxDamageDice"];
    if (typeof formula !== "string") {
      return null;
    }
    const parsed = parseFormula(formula);
    if (!parsed.ok) {
      return parsed.detail;
    }
    if (typeof maxDice === "number") {
      const n = parsed.terms.reduce((sum, term) => (term.kind === "dice" ? sum + term.n : sum), 0);
      if (n > maxDice) {
        return `at most ${maxDice} damage dice`;
      }
    }
    return null;
  },
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const type = typeof ctx.step.params["type"] === "string" ? ctx.step.params["type"] : "untyped";
    const doubled = ctx.step.params["double"] === true;
    if (typeof ctx.step.params["amount"] === "number" && ctx.step.params["formula"] === undefined) {
      const total = Number(ctx.step.params["amount"]);
      const output = { total, instances: [{ type, amount: total }] };
      return {
        ok: true,
        type: "damageRolled",
        payload: { kind: "damageRolled", step: ctx.step, output },
        output,
        perceiverIds: [target],
        actorEntityId: ctx.actor,
      };
    }
    const formula = String(ctx.step.params["formula"] ?? "0");
    const parsed = parseFormula(formula);
    if (!parsed.ok) {
      return rejectHalt("schema", parsed.detail);
    }
    const rolled = rollTerms(ctx.writer.working.rng, parsed, doubled ? { double: true } : {});
    ctx.writer.set(["rng"], rolled.rng);
    ctx.writer.setDice([rolled.record]);
    const output = { total: rolled.record.total, instances: [{ type, amount: rolled.record.total }] };
    return {
      ok: true,
      type: "damageRolled",
      payload: { kind: "damageRolled", step: ctx.step, roll: rolled.record, output },
      output,
      perceiverIds: [target],
      actorEntityId: ctx.actor,
    };
  },
});

import type { Step, StepAtom, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { parseFormula, rollTerms } from "../dice.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "rollDamage",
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
    const formula = String(ctx.step.params["formula"] ?? "0");
    const parsed = parseFormula(formula);
    if (!parsed.ok) {
      return rejectHalt("schema", parsed.detail);
    }
    const doubled = ctx.step.params["double"] === true;
    const rolled = rollTerms(ctx.writer.working.rng, parsed, doubled ? { double: true } : {});
    ctx.writer.set(["rng"], rolled.rng);
    ctx.writer.setDice([rolled.record]);
    const apply: Step = {
      id: `${ctx.step.id}_apply`,
      kind: "applyDamage",
      depth: ctx.step.depth,
      params: {
        target,
        amount: rolled.record.total,
        raw: rolled.record.total,
        type: ctx.step.params["type"] ?? "untyped",
        ...(ctx.step.params["nonlethal"] === true ? { nonlethal: true } : {}),
        ...(doubled ? { crit: true } : {}),
      },
    };
    return {
      ok: true,
      type: "stepResolved",
      payload: { kind: "stepResolved", step: ctx.step, roll: rolled.record, outcome: "always" },
      outcome: undefined,
      perceiverIds: [target],
      actorEntityId: ctx.actor,
      push: [apply],
    };
  },
});

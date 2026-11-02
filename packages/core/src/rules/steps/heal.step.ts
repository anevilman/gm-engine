import type { Step, StepAtom, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { DefaultStepOutput, defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "heal",
  output: DefaultStepOutput,
  validate: (atom: StepAtom, bounds?: Record<string, unknown>) => {
    const maxHeal = bounds?.["maxHeal"];
    const amount = atom.params["amount"];
    if (typeof maxHeal === "number" && typeof amount === "number" && amount > maxHeal) {
      return `heal exceeds ${maxHeal}`;
    }
    return null;
  },
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const entity = creatureOf(ctx.writer.working, target);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown entity ${target}`);
    }
    const amount = Math.max(0, Number(ctx.step.params["amount"] ?? 0));
    const hp = entity.fields.hp;
    const current = Math.min(hp.max, hp.current + amount);
    ctx.writer.engineSet(target, "fields.hp", { ...hp, current }, "hp pinned, heal not applied");
    return {
      ok: true,
      type: "stepResolved",
      payload: { kind: "stepResolved", step: ctx.step, healed: current - hp.current },
      output: { ok: true as const, healed: current - hp.current },
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

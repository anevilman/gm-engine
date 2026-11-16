import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export default defineStep({
  kind: "spendAmmo",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const who = idOf(ctx.step, ctx.actor);
    const slug = typeof ctx.step.params["ammo"] === "string" ? ctx.step.params["ammo"] : "";
    const entity = creatureOf(ctx.writer.working, who);
    if (!entity || !slug) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: slug ? `unknown creature ${who}` : "no ammo slug", who },
        output: { ok: true as const },
        perceiverIds: [who],
        actorEntityId: who,
      };
    }
    const ammo = { ...(entity.fields.ammo ?? {}) };
    const left = ammo[slug] ?? 0;
    if (left <= 0) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "no ammo", who, ammo: slug },
        output: { ok: true as const },
        perceiverIds: [who],
        actorEntityId: who,
      };
    }
    ammo[slug] = left - 1;
    ctx.writer.engineSet(who, "fields.ammo", ammo, "ammo pinned, not spent");
    return {
      ok: true,
      type: "ammoSpent",
      payload: { kind: "ammoSpent", who, ammo: slug, left: left - 1 },
      output: { ok: true as const, ammo: slug, left: left - 1 },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

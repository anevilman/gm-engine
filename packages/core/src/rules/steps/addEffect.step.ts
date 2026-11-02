import type { Step, StepAtom, WorldState } from "../../types.ts";
import { bearerExists, creatureOf } from "../actors.ts";
import { afterDeadAdded, afterDyingChanged } from "../consequences.ts";
import { applyAddEffect } from "../effects.ts";
import { DefaultStepOutput, defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "addEffect",
  output: DefaultStepOutput,
  validate: (atom: StepAtom, bounds?: Record<string, unknown>) => {
    const allowedSlugs = bounds?.["effectSlugs"];
    const raw = atom.params["effect"];
    let slug: string | undefined;
    if (typeof raw === "string") {
      slug = raw;
    } else if (raw && typeof raw === "object" && "slug" in raw && typeof (raw as { slug: unknown }).slug === "string") {
      slug = (raw as { slug: string }).slug;
    }
    if (Array.isArray(allowedSlugs) && slug !== undefined && !allowedSlugs.includes(slug)) {
      return `effect ${slug} is not allowed`;
    }
    return null;
  },
  preconditions: (state: WorldState, actor: string, step: Step) => {
    const id = idOf(step, actor);
    if (!bearerExists(state, id)) {
      return { ok: false, why: `no creature ${id}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const spec = (ctx.step.params["effect"] as never) ?? { slug: String(ctx.step.params["slug"] ?? "") };
    const value = typeof ctx.step.params["value"] === "number" ? ctx.step.params["value"] : undefined;
    const added = applyAddEffect(ctx.writer, target, spec, `eff_${ctx.session.cmdId}_${ctx.stepId}`, value);
    if (!added.ok) {
      return rejectHalt(added.reason ?? "schema", added.detail);
    }
    return {
      ok: true,
      type: added.type,
      payload: added.payload,
      output: { ok: true as const },
      perceiverIds: [target],
      actorEntityId: target,
      afterCommit: () => {
        const entity = creatureOf(ctx.session.working, target);
        if (!entity) {
          return;
        }
        if (entity.fields.effects.some((effect) => effect.slug === "dead")) {
          afterDeadAdded(ctx.session, target);
        }
        afterDyingChanged(ctx.session, target);
      },
    };
  },
});

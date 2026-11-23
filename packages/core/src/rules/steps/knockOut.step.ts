import { activityOf } from "../activity-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { hasAttribute } from "../../location.ts";
import { writeAttribute } from "../effects.ts";
import { narration } from "../narrate.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "knockOut",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, target);
    if (!entity || hasAttribute(entity, "unconscious") || hasAttribute(entity, "dead")) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "knockOut does not apply", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const activity = activityOf(ctx.writer.working, ctx.activityId);
    const apply = activity?.fields["applyDamage"] as { nonlethal?: boolean } | undefined;
    const nonlethal = apply?.nonlethal === true || activity?.fields["nonlethal"] === true;
    if (entity.fields.hp.current > 0 || !nonlethal) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "knockOut does not apply", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const wrote = writeAttribute(ctx.writer, target, "unconscious", true, "attributes pinned, unconscious not added");
    const text = narration(ctx.step.params["line"], entity.name);
    return {
      ok: true,
      type: wrote ? "knockedOut" : "stepSkipped",
      payload: { kind: wrote ? "effectAdded" : "stepSkipped", target, reason: "knockOut", ...(text ? { text } : {}) },
      output: { ok: true as const, skipped: !wrote },
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

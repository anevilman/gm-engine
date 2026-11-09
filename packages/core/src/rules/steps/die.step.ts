import { activityOf } from "../activity-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { attributeNumber, hasAttribute } from "../../location.ts";
import { writeAttribute } from "../effects.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import type { Step, WorldState } from "../../types.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

function dyingThreshold(entity: NonNullable<ReturnType<typeof creatureOf>>): number {
  return 4 - attributeNumber(entity, "doomed");
}

export default defineStep({
  kind: "die",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, target);
    if (!entity || hasAttribute(entity, "dead")) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "already dead or missing", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const activity = activityOf(ctx.writer.working, ctx.activityId);
    const apply = activity?.fields["applyDamage"] as { nonlethal?: boolean } | undefined;
    const dying = attributeNumber(entity, "dying");
    const fromDying = dying > 0 && dying >= dyingThreshold(entity);
    const fromDamage = apply !== undefined;
    if (fromDamage && !fromDying) {
      if (entity.fields.hp.current > 0 || entity.kind === "pc" || apply?.nonlethal === true || activity?.fields["nonlethal"] === true) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", why: "death does not apply", target },
          output: { ok: true as const },
          perceiverIds: [target],
          actorEntityId: target,
        };
      }
    } else if (dying > 0 && !fromDying) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "dying below threshold", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const wrote = writeAttribute(ctx.writer, target, "dead", true, "attributes pinned, dead not added");
    if (!wrote) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "attributes pinned, dead not added", target, skipped: ctx.writer.skipped },
        output: { ok: true as const, skipped: true },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    return {
      ok: true,
      type: "died",
      payload: { kind: "died", target },
      output: { ok: true as const },
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

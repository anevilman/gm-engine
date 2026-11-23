import { activityOf } from "../activity-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { attributeNumber, hasAttribute } from "../../location.ts";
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
  kind: "startDying",
  output: DefaultStepOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, target);
    if (!entity || entity.kind !== "pc" || hasAttribute(entity, "dead")) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "startDying does not apply", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    if (entity.fields.hp.current > 0) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "hp above 0", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const activity = activityOf(ctx.writer.working, ctx.activityId);
    const apply = activity?.fields["applyDamage"] as { crit?: boolean; nonlethal?: boolean } | undefined;
    const nonlethal = apply?.nonlethal === true || activity?.fields["nonlethal"] === true;
    const existing = hasAttribute(entity, "dying") ? attributeNumber(entity, "dying") : undefined;
    if (existing === undefined && nonlethal) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: "nonlethal", target },
        output: { ok: true as const },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const crit = ctx.step.params["crit"] === true || apply?.crit === true;
    const wounded = attributeNumber(entity, "wounded");
    const bump = crit ? 2 : 1;
    const nextValue = existing === undefined ? bump + wounded : existing + bump;
    writeAttribute(ctx.writer, target, "dying", nextValue, `attributes pinned, dying ${nextValue} not applied`);
    if (!hasAttribute(ctx.writer.working.entities[target] ?? entity, "unconscious")) {
      writeAttribute(ctx.writer, target, "unconscious", true, "attributes pinned, unconscious not added");
    }
    const latest = creatureOf(ctx.writer.working, target) ?? entity;
    const threshold = 4 - attributeNumber(latest, "doomed");
    const push = nextValue >= threshold ? [{ kind: "die" as const, params: { target } }] : [];
    const text = narration(ctx.step.params["line"], latest.name, nextValue);
    return {
      ok: true,
      type: "effectAdded",
      payload: { kind: "effectAdded", target, reason: "startDying", dying: nextValue, crit, ...(text ? { text } : {}) },
      output: { ok: true as const, dying: nextValue, crit },
      perceiverIds: [target],
      actorEntityId: target,
      push,
    };
  },
});

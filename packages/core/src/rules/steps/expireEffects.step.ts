import { isCreature } from "../../location.ts";
import { tracing } from "../../trace.ts";
import type { EffectInstance, Step } from "../../types.ts";
import { DefaultStepOutput, defineStep, type StepRunCtx } from "../step-def.ts";
import { hydrateAtoms } from "../hydrate.ts";
import { resolveParams } from "../placeholders.ts";

function idOf(step: Step, actor: string): string {
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return typeof step.params["target"] === "string" ? step.params["target"] : who;
}

function pointOf(step: Step): "turnStart" | "turnEnd" {
  return step.params["at"] === "turnEnd" ? "turnEnd" : "turnStart";
}

function scan(
  _id: string,
  effects: readonly EffectInstance[],
  actor: string,
  point: "turnStart" | "turnEnd",
): { next: EffectInstance[]; expiring: EffectInstance[]; ticked: boolean } {
  let ticked = false;
  const next: EffectInstance[] = [];
  const expiring: EffectInstance[] = [];
  for (const effect of effects) {
    const duration = effect.duration;
    if (duration.kind === "untilTurnStart" && point === "turnStart" && duration.of === actor) {
      expiring.push(effect);
      continue;
    }
    if (duration.kind === "untilTurnEnd" && point === "turnEnd" && duration.of === actor) {
      expiring.push(effect);
      continue;
    }
    if (duration.kind === "rounds" && duration.endsAt === point && duration.of === actor) {
      if (duration.n <= 1) {
        expiring.push(effect);
        continue;
      }
      next.push({ ...effect, duration: { ...duration, n: duration.n - 1 } });
      ticked = true;
      continue;
    }
    next.push(effect);
  }
  return { next, expiring, ticked };
}

export default defineStep({
  kind: "expireEffects",
  output: DefaultStepOutput,
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => {
    const actor = idOf(ctx.step, ctx.actor);
    const point = pointOf(ctx.step);
    const pushed: Step[] = [];
    const expired = ctx.session.trace ? ([] as string[]) : undefined;
    for (const entity of Object.values(ctx.writer.working.entities)) {
      const effects = isCreature(entity) ? entity.fields.effects : entity.kind === "activity" ? [] : (entity.fields.effects ?? []);
      const { next, expiring, ticked } = scan(entity.id, effects, actor, point);
      if (ticked) {
        ctx.writer.engineSet(entity.id, "fields.effects", next.concat(expiring), "effects pinned, duration tick skipped");
      }
      for (const effect of expiring) {
        expired?.push(effect.slug);
        for (const hook of effect.hooks) {
          if (hook.kind !== "timing" || hook.at !== "expire") {
            continue;
          }
          const hydrated = hydrateAtoms(hook.push);
          for (const child of hydrated) {
            child.params = resolveParams(child.params, {
              state: ctx.writer.working,
              actor,
              self: entity.id,
              effect,
              target: entity.id,
            });
            pushed.push(child);
          }
        }
        pushed.push({ kind: "removeEffect", params: { target: entity.id, effectId: effect.id, reason: "expired" } });
      }
    }
    for (const map of Object.values(ctx.writer.working.maps)) {
      const { next, expiring, ticked } = scan(map.id, map.effects ?? [], actor, point);
      if (ticked) {
        ctx.writer.set(["maps", map.id, "effects"], next.concat(expiring));
      }
      for (const effect of expiring) {
        expired?.push(`${map.id}:${effect.slug}`);
        for (const hook of effect.hooks) {
          if (hook.kind !== "timing" || hook.at !== "expire") {
            continue;
          }
          const hydrated = hydrateAtoms(hook.push);
          for (const child of hydrated) {
            child.params = resolveParams(child.params, {
              state: ctx.writer.working,
              actor,
              self: map.id,
              effect,
              target: map.id,
            });
            pushed.push(child);
          }
        }
        pushed.push({ kind: "removeEffect", params: { target: map.id, effectId: effect.id, reason: "expired" } });
      }
    }
    if (expired && tracing(ctx.session.trace)) {
      ctx.session.trace.record({
        kind: "timing",
        at: "expire",
        actor,
        detail: expired.length > 0 ? expired.join(",") : "none",
      });
    }
    return {
      ok: true,
      type: "effectsExpired",
      payload: { kind: "effectsExpired", actor, at: point },
      output: { ok: true as const },
      perceiverIds: [actor],
      actorEntityId: actor,
      push: pushed,
    };
  },
});

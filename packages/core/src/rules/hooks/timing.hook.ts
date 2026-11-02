import type { EffectInstance, Step, WorldState } from "../../types.ts";
import { hydrateAtoms } from "../hydrate.ts";
import { defineHook } from "../hook-def.ts";
import { resolveParams } from "../placeholders.ts";

export interface ExpiringEffect {
  entityId: string;
  effectId: string;
  effect: EffectInstance;
}

/**
 * Expire hooks on effects that are about to drop, then turnStart/turnEnd hooks
 * on the actor's own effects.
 */
export function timingSteps(
  state: WorldState,
  actor: string,
  point: "turnStart" | "turnEnd",
  expiring: readonly ExpiringEffect[],
  ownEffects: readonly EffectInstance[],
): Step[] {
  const steps: Step[] = [];
  for (const item of expiring) {
    for (const hook of item.effect.hooks) {
      if (hook.kind !== "timing" || hook.at !== "expire") {
        continue;
      }
      const hydrated = hydrateAtoms(hook.push);
      for (const child of hydrated) {
        child.params = resolveParams(child.params, {
          state,
          actor,
          self: item.entityId,
          effect: item.effect,
          target: item.entityId,
        });
        steps.push(child);
      }
    }
    steps.push({
      kind: "removeEffect",
      params: { target: item.entityId, effectId: item.effectId, reason: "expired" },
    });
  }
  const remainingIds = new Set(expiring.filter((item) => item.entityId === actor).map((item) => item.effectId));
  for (const effect of ownEffects) {
    if (remainingIds.has(effect.id)) {
      continue;
    }
    for (const hook of effect.hooks) {
      if (hook.kind !== "timing" || hook.at !== point) {
        continue;
      }
      const hydrated = hydrateAtoms(hook.push);
      for (const child of hydrated) {
        child.params = resolveParams(child.params, {
          state,
          actor,
          self: actor,
          effect,
          target: actor,
        });
        steps.push(child);
      }
    }
  }
  return steps;
}

export default defineHook({ kind: "timing" });

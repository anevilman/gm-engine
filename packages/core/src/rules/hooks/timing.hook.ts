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
 * on the actor's own effects. Collected scope is not scanned here: a turn
 * boundary stays the actor's own timing list so existing turn events do not
 * grow when someone else on the map has a timing hook.
 */
export function timingSteps(
  state: WorldState,
  actor: string,
  point: "turnStart" | "turnEnd",
  expiring: readonly ExpiringEffect[],
  ownEffects: readonly EffectInstance[],
): Step[] {
  const steps: Step[] = [];
  let n = 0;
  for (const item of expiring) {
    for (const hook of item.effect.hooks) {
      if (hook.kind !== "timing" || hook.at !== "expire") {
        continue;
      }
      const hydrated = hydrateAtoms(hook.push, 0, `expire${n}_`);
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
    n += 1;
    steps.push({
      id: `exp${n}`,
      kind: "removeEffect",
      depth: 0,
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
      const hydrated = hydrateAtoms(hook.push, 0, `t${n}_`);
      n += 1;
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

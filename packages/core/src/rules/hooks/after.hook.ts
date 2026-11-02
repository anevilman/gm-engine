import type { Step, WorldState } from "../../types.ts";
import { hydrateAtoms } from "../hydrate.ts";
import { defineHook } from "../hook-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";
import { resolveParams } from "../placeholders.ts";
import { stepPlaceholderCtx } from "../step-ctx.ts";

/** After-hooks push steps in collected order. */
export function expandAfter(
  state: WorldState,
  actor: string,
  step: Step,
  extra?: { self?: string; activityId?: string; parentId?: string },
): Step[] {
  const matched = matchingHooks(collectEffects(state, involvedIds(step, actor)), "after", step, actor);
  const out: Step[] = [];
  for (const item of matched) {
    const hydrated = hydrateAtoms(item.hook.push);
    const withParams = hydrated.map((child) => ({
      ...child,
      params: resolveParams(
        child.params,
        stepPlaceholderCtx(state, actor, child, {
          self: extra?.self ?? item.entityId,
          effect: item.effect,
          activityId: extra?.activityId,
          parentId: extra?.parentId,
        }),
      ),
    }));
    out.push(...withParams);
  }
  return out;
}

export default defineHook({ kind: "after" });

import type { Step, WorldState } from "../../types.ts";
import { hydrateAtoms } from "../hydrate.ts";
import { defineHook } from "../hook-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";
import { resolveParams } from "../placeholders.ts";
import { stepPlaceholderCtx } from "../step-ctx.ts";

/** After-hooks push steps in collected order, hydrated one level deeper. */
export function expandAfter(state: WorldState, actor: string, step: Step): Step[] {
  const matched = matchingHooks(collectEffects(state, involvedIds(step, actor)), "after", step, actor);
  const out: Step[] = [];
  for (const item of matched) {
    const hydrated = hydrateAtoms(item.hook.push, step.depth + 1, `${step.id}_after_`);
    const withParams = hydrated.map((child) => ({
      ...child,
      params: resolveParams(child.params, stepPlaceholderCtx(state, actor, child, { self: item.entityId, effect: item.effect })),
    }));
    out.push(...withParams);
  }
  return out;
}

export default defineHook({ kind: "after" });

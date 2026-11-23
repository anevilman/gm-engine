import type { Step, WorldState } from "../types.ts";
import type { PlaceholderCtx } from "./placeholder-def.ts";

export function stepPlaceholderCtx(state: WorldState, actor: string, step: Step, extra?: Partial<PlaceholderCtx>): PlaceholderCtx {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : extra?.target;
  return {
    state,
    actor,
    target,
    self: extra?.self ?? actor,
    effect: extra?.effect,
    remaining: extra?.remaining,
    damageType: typeof step.params["type"] === "string" ? step.params["type"] : extra?.damageType,
    activityId: extra?.activityId,
    parentId: extra?.parentId,
    params: step.params,
  };
}

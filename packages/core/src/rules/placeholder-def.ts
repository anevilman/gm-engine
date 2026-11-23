import type { EffectInstance, WorldState } from "../types.ts";

export interface PlaceholderCtx {
  state: WorldState;
  actor: string;
  effect?: EffectInstance;
  self?: string;
  target?: string;
  remaining?: number;
  damageType?: string;
  activityId?: string;
  parentId?: string;
  attrSlug?: string;
  /** Params of the step being resolved. `{param}` reads `paramName` from here. */
  params?: Record<string, unknown>;
  paramName?: string;
}

export interface PlaceholderDef {
  kind: string;
  resolve: (ctx: PlaceholderCtx) => unknown;
}

export function definePlaceholder(def: PlaceholderDef): PlaceholderDef {
  return def;
}

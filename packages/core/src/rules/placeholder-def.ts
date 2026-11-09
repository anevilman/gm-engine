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
}

export interface PlaceholderDef {
  kind: string;
  resolve: (ctx: PlaceholderCtx) => unknown;
}

export function definePlaceholder(def: PlaceholderDef): PlaceholderDef {
  return def;
}

import { getPlaceholderRegistry } from "../registry.ts";
import type { PlaceholderCtx, PlaceholderDef } from "./placeholder-def.ts";

export type { PlaceholderCtx } from "./placeholder-def.ts";

/**
 * Closed placeholder set. Content is data-only: these tokens are resolved by
 * code, never evaluated as expressions. Each token lives in a
 * `*.placeholder.ts` file and is registered by kind.
 *
 *   $value           carrying effect's numeric value (0 when absent, any bearer)
 *   -$value          negated $value
 *   $casterSpellDC   effective(actor, "dc:spell")
 *   $target          step target entity id
 *   $self            hook bearer id (a map id when the bearer is a map)
 *   $actor           action actor entity id
 *   $remaining       applyDamage amount after a reaction's hardness reduction
 *   $damageType      current applyDamage type
 *   {param: "<name>"}  copy that param from the step being resolved
 */
export function resolvePlaceholder(raw: unknown, ctx: PlaceholderCtx): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  const def = getPlaceholderRegistry<PlaceholderDef>().get(raw);
  if (!def) {
    return raw;
  }
  return def.resolve(ctx);
}

export function resolveParams(params: Record<string, unknown>, ctx: PlaceholderCtx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    out[key] = resolveDeep(value, ctx);
  }
  return out;
}

function isAttrRef(value: object): value is { attr: string; neg?: boolean; add?: number } {
  const record = value as Record<string, unknown>;
  if (typeof record["attr"] !== "string") {
    return false;
  }
  for (const key of Object.keys(record)) {
    if (key !== "attr" && key !== "neg" && key !== "add") {
      return false;
    }
  }
  if (record["neg"] !== undefined && typeof record["neg"] !== "boolean") {
    return false;
  }
  if (record["add"] !== undefined && typeof record["add"] !== "number") {
    return false;
  }
  return true;
}

function isParamRef(value: object): value is { param: string } {
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  return keys.length === 1 && keys[0] === "param" && typeof record["param"] === "string";
}

function resolveDeep(value: unknown, ctx: PlaceholderCtx): unknown {
  if (typeof value === "string") {
    return resolvePlaceholder(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveDeep(item, ctx));
  }
  if (value !== null && typeof value === "object") {
    if (isAttrRef(value)) {
      const raw = resolvePlaceholder("{attr}", { ...ctx, attrSlug: value.attr });
      const n = typeof raw === "number" ? raw : Number(raw);
      const signed = value.neg === true ? -n : n;
      return signed + (value.add ?? 0);
    }
    if (isParamRef(value)) {
      return resolvePlaceholder("{param}", { ...ctx, paramName: value.param });
    }
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(record)) {
      out[key] = resolveDeep(child, ctx);
    }
    return out;
  }
  return value;
}

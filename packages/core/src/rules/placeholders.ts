import { effective } from "./effective.ts";
import type { EffectInstance, WorldState } from "../types.ts";

/**
 * Closed placeholder set. Content is data-only: these tokens are resolved by
 * code, never evaluated as expressions.
 *
 *   $value           carrying effect's numeric value
 *   -$value          negated $value
 *   $casterSpellDC   effective(actor, "dc:spell")
 *   $target          step target entity id
 *   $self            hook-bearing entity id
 *   $actor           action actor entity id
 *   $remaining       applyDamage amount after a reaction's hardness reduction
 *   $damageType      current applyDamage type
 */
export interface PlaceholderCtx {
  state: WorldState;
  actor: string;
  effect?: EffectInstance;
  self?: string;
  target?: string;
  remaining?: number;
  damageType?: string;
}

export function resolvePlaceholder(raw: unknown, ctx: PlaceholderCtx): unknown {
  if (typeof raw !== "string") {
    return raw;
  }
  switch (raw) {
    case "$value":
      return ctx.effect?.value ?? 0;
    case "-$value":
      return -(ctx.effect?.value ?? 0);
    case "$casterSpellDC":
      return effective(ctx.state, ctx.actor, "dc:spell").value;
    case "$target":
      return ctx.target ?? "";
    case "$self":
      return ctx.self ?? ctx.actor;
    case "$actor":
      return ctx.actor;
    case "$remaining":
      return ctx.remaining ?? 0;
    case "$damageType":
      return ctx.damageType ?? "untyped";
    default:
      return raw;
  }
}

export function resolveParams(params: Record<string, unknown>, ctx: PlaceholderCtx): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    out[key] = resolveDeep(value, ctx);
  }
  return out;
}

function resolveDeep(value: unknown, ctx: PlaceholderCtx): unknown {
  if (typeof value === "string") {
    return resolvePlaceholder(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveDeep(item, ctx));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(record)) {
      out[key] = resolveDeep(child, ctx);
    }
    return out;
  }
  return value;
}

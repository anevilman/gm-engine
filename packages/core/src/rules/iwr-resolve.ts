import type { Session } from "../draft.ts";
import { tracing } from "../trace.ts";
import type { Step, WorldState } from "../types.ts";
import { iwrApplies } from "./damage-type.ts";
import { collectEffects, involvedIds, matchingHooks, whenMatches } from "./hooks.ts";

export type IwrKind = "immunity" | "weakness" | "resistance";

export interface IwrCandidate {
  source: string;
  hookId: string;
  type: string;
  /** Immunity with no stored value counts as 1. */
  value: number;
}

export interface IwrAdjustment {
  by: number;
  modifiedBy: { source: string; hookId: string; by: number }[];
}

const EVENT: Record<IwrKind, string> = {
  immunity: "immunityChecked",
  weakness: "weaknessApplied",
  resistance: "resistanceApplied",
};

export function hookIdOf(effectId: string, hookIndex: number): string {
  return `${effectId}:${hookIndex}`;
}

function targetOf(step: Step, actor: string): string {
  return typeof step.params["target"] === "string" ? step.params["target"] : actor;
}

function damageTypeOf(step: Step): string {
  return typeof step.params["type"] === "string" ? step.params["type"] : "untyped";
}

function amountOf(step: Step): number {
  return typeof step.params["amount"] === "number" ? step.params["amount"] : 0;
}

/** Matching `iwr` hooks that apply to the step's target. */
export function iwrCandidates(state: WorldState, actor: string, step: Step, kind: IwrKind): IwrCandidate[] {
  const target = targetOf(step, actor);
  const damageType = damageTypeOf(step);
  const out: IwrCandidate[] = [];
  for (const item of collectEffects(state, involvedIds(step, actor))) {
    if (item.hook.kind !== "iwr" || item.hook.iwr !== kind) {
      continue;
    }
    if (!item.appliesToAll.includes(target)) {
      continue;
    }
    const when = item.hook.when;
    if (!whenMatches(when, { actor, appliesTo: item.appliesToAll, step, state, bearerId: item.entityId })) {
      continue;
    }
    if (!iwrApplies(item.hook.type, damageType, item.hook.exceptions)) {
      continue;
    }
    const stored = item.hook.value;
    out.push({
      source: item.entityId,
      hookId: hookIdOf(item.effect.id, item.hookIndex),
      type: item.hook.type,
      value: kind === "immunity" ? (stored ?? 1) : (stored ?? 0),
    });
  }
  return out;
}

/**
 * `reduceDamage` before-hooks on this step lower every candidate before the
 * highest is chosen. On `applyImmunity` that is how a feat overcomes immunity.
 * The same op on `applyDamage` still reduces the damage amount, in `applyBefore`.
 */
export function iwrAdjustment(state: WorldState, actor: string, step: Step): IwrAdjustment {
  const damageType = damageTypeOf(step);
  const hooks = matchingHooks(collectEffects(state, involvedIds(step, actor)), "before", step, actor, state);
  const modifiedBy: IwrAdjustment["modifiedBy"] = [];
  let by = 0;
  for (const item of hooks) {
    if (item.hook.op.op !== "reduceDamage") {
      continue;
    }
    const opType = item.hook.op.type;
    if (opType !== undefined && !iwrApplies(opType, damageType)) {
      continue;
    }
    const amount = item.hook.op.by === "$value" ? (item.effect.value ?? 0) : item.hook.op.by;
    if (!Number.isFinite(amount) || amount === 0) {
      continue;
    }
    by += amount;
    modifiedBy.push({
      source: item.entityId,
      hookId: hookIdOf(item.effect.id, item.hookIndex),
      by: amount,
    });
  }
  return { by, modifiedBy };
}

interface Chosen {
  immune: boolean;
  amount: number;
  value: number;
  delta: number;
  source?: string;
  hookId?: string;
  modifiedBy: IwrAdjustment["modifiedBy"];
}

function choose(kind: IwrKind, incoming: number, candidates: readonly IwrCandidate[], adjustment: IwrAdjustment): Chosen {
  let best: IwrCandidate | undefined;
  let bestValue = -1;
  for (const candidate of candidates) {
    const value = Math.max(0, candidate.value - adjustment.by);
    if (value > bestValue) {
      best = candidate;
      bestValue = value;
    }
  }
  const value = best ? Math.max(0, best.value - adjustment.by) : 0;
  if (kind === "immunity") {
    const immune = value > 0;
    return {
      immune,
      amount: immune ? 0 : incoming,
      value: immune ? value : 0,
      delta: immune ? -incoming : 0,
      ...(best ? { source: best.source, hookId: best.hookId } : {}),
      modifiedBy: adjustment.modifiedBy,
    };
  }
  const delta = kind === "weakness" ? value : -Math.min(incoming, value);
  return {
    immune: false,
    amount: Math.max(0, incoming + delta),
    value,
    delta,
    ...(best ? { source: best.source, hookId: best.hookId } : {}),
    modifiedBy: adjustment.modifiedBy,
  };
}

export function resolveIwrKind(
  session: Session,
  actor: string,
  step: Step,
  kind: IwrKind,
): {
  type: string;
  payload: Record<string, unknown>;
  output: { immune: boolean; amount: number; value: number; delta: number };
  target: string;
} {
  const target = targetOf(step, actor);
  const damageType = damageTypeOf(step);
  const incoming = amountOf(step);
  const adjustment = iwrAdjustment(session.working, actor, step);
  const chosen = choose(kind, incoming, iwrCandidates(session.working, actor, step, kind), adjustment);
  if (session.trace !== undefined && tracing(session.trace) && adjustment.modifiedBy.length > 0) {
    session.trace.record({
      kind: "before",
      op: "reduceDamage",
      outcome: "adjusted",
      amount: adjustment.by,
    });
  }
  const payload: Record<string, unknown> = {
    kind: EVENT[kind],
    target,
    type: damageType,
    value: chosen.value,
    delta: chosen.delta,
  };
  if (chosen.source !== undefined) {
    payload["source"] = chosen.source;
  }
  if (chosen.hookId !== undefined) {
    payload["hookId"] = chosen.hookId;
  }
  if (chosen.modifiedBy.length > 0) {
    payload["modifiedBy"] = chosen.modifiedBy;
  }
  return {
    type: EVENT[kind],
    payload,
    output: { immune: chosen.immune, amount: chosen.amount, value: chosen.value, delta: chosen.delta },
    target,
  };
}

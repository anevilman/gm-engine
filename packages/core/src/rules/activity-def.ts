import type { z } from "zod";
import { isActivity, isCreature, isUnconsciousOrDead } from "../location.ts";
import type {
  ActivityCost,
  ActivityEntity,
  ActivityFields,
  ActivityKind,
  CreatureEntity,
  Entity,
  EntityId,
  RejectReason,
  Step,
  StrikeTemplate,
  WorldState,
} from "../types.ts";
import { creatureActions } from "./effects.ts";

export interface ActivityView {
  id: EntityId;
  kind: ActivityKind | "command" | string;
  command?: string;
  actor: EntityId;
  targets: EntityId[];
  /** First target, if any. */
  target: EntityId | undefined;
  parent?: EntityId;
  step: number;
  done: boolean;
  cancelled: boolean;
  status: import("../types.ts").ActivityStatus;
  rootSeq: number;
  stepsRun?: number;
  attackRoll?: { total: number; dc: number; degree: string; dice: number[]; modifiers: unknown[] };
  savingThrow?: { total: number; dc: number; degree: string; dice: number[]; modifiers: unknown[] };
  rollDamage?: { total: number; instances: { type: string; amount: number }[] };
  applyDamage?: { applied: number; skipped: boolean };
  spendActions?: { spent: number; left: number };
  strikes?: unknown;
  weapon?: unknown;
  formula?: string;
  amount?: number;
  damageType?: string;
  nonlethal?: boolean;
  mode?: string;
  redirectTo?: unknown;
  encounterOrder?: string[];
  encounterTurnIndex?: number;
  x?: number;
  y?: number;
  offGuard?: boolean;
  strike?: StrikeTemplate;
  deadly?: { total?: number };
  participants?: string[];
  initiativeStats?: string[];
  mapId?: string;
}

export type RunResult = { do: Step[]; next: number } | { do?: Step[]; done: true };

export interface ActivityQuery {
  actor: CreatureEntity;
  targets: Entity[];
  state: WorldState;
  params?: Record<string, unknown>;
  hasShield(): boolean;
  wieldsWeapon(): boolean;
}

export interface ActivityDef {
  kind: string;
  cost?: ActivityCost;
  traits?: string[];
  requirements?: (q: ActivityQuery) => true | string | { reason: RejectReason; detail: string };
  run: (a: ActivityView, step: number) => RunResult | undefined;
}

export function defineActivity(def: ActivityDef): ActivityDef {
  return def;
}

export function activityOf(state: WorldState, id: string): ActivityEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isActivity(entity)) {
    return undefined;
  }
  return entity;
}

export function activityView(entity: ActivityEntity): ActivityView {
  const fields = entity.fields as ActivityFields & ActivityView;
  return {
    ...fields,
    id: entity.id,
    target: fields.targets[0],
  };
}

export function pendingRootSeq(state: WorldState): number {
  const pausedId = state.pending?.paused?.activityId;
  if (pausedId) {
    return activityOf(state, pausedId)?.fields.rootSeq ?? 0;
  }
  const front = state.pending?.queue[0]?.activityId;
  if (front) {
    return activityOf(state, front)?.fields.rootSeq ?? 0;
  }
  return 0;
}

export function isActivityEntity(entity: Entity | undefined): entity is ActivityEntity {
  return entity !== undefined && isActivity(entity);
}

export function unfinishedTopLevel(state: WorldState, actorId: string): ActivityEntity | undefined {
  for (const entity of Object.values(state.entities)) {
    if (!isActivity(entity)) {
      continue;
    }
    const fields = entity.fields;
    if (fields.actor === actorId && !fields.done && !fields.cancelled && fields.parent === undefined) {
      return entity;
    }
  }
  return undefined;
}

export function childrenOf(state: WorldState, parentId: string): ActivityEntity[] {
  return Object.values(state.entities).filter(
    (entity): entity is ActivityEntity => isActivity(entity) && entity.fields.parent === parentId && !entity.fields.done,
  );
}

export function rootActivityId(state: WorldState, activityId: string): string {
  let current = activityOf(state, activityId);
  const seen = new Set<string>();
  while (current?.fields.parent) {
    if (seen.has(current.id)) {
      break;
    }
    seen.add(current.id);
    const parent = activityOf(state, current.fields.parent);
    if (!parent) {
      break;
    }
    current = parent;
  }
  return current?.id ?? activityId;
}

export function actorCanAct(state: WorldState, actorId: string): { ok: true; actor: CreatureEntity } | { ok: false; why: string } {
  const entity = state.entities[actorId];
  if (!entity) {
    return { ok: false, why: `unknown entity ${actorId}` };
  }
  if (!isCreature(entity)) {
    return { ok: false, why: `entity ${actorId} cannot act` };
  }
  if (isUnconsciousOrDead(entity)) {
    return { ok: false, why: `${actorId} cannot act` };
  }
  return { ok: true, actor: entity };
}

export function costPayable(state: WorldState, actorId: string, cost: ActivityCost | undefined): { ok: true } | { ok: false; why: string } {
  if (!cost || "free" in cost) {
    return { ok: true };
  }
  const actor = state.entities[actorId];
  if (!actor || !isCreature(actor)) {
    return { ok: false, why: `entity ${actorId} cannot pay cost` };
  }
  const actions = creatureActions(actor);
  if ("actions" in cost) {
    if (actions.left < cost.actions) {
      return { ok: false, why: `${actorId} has ${actions.left} action(s) left, need ${cost.actions}` };
    }
    return { ok: true };
  }
  if (!actions.reaction) {
    return { ok: false, why: `${actorId} has no reaction` };
  }
  return { ok: true };
}

export function activityQuery(
  state: WorldState,
  actorId: string,
  targetIds: readonly string[],
  params?: Record<string, unknown>,
): ActivityQuery | { ok: false; why: string } {
  const can = actorCanAct(state, actorId);
  if (!can.ok) {
    return can;
  }
  const targets: Entity[] = [];
  for (const id of targetIds) {
    const entity = state.entities[id];
    if (!entity) {
      return { ok: false, why: `unknown target ${id}` };
    }
    targets.push(entity);
  }
  return {
    actor: can.actor,
    targets,
    state,
    ...(params ? { params } : {}),
    hasShield: () => can.actor.fields.shield !== undefined,
    wieldsWeapon: () => can.actor.fields.strikes.length > 0,
  };
}

export function emptyPending(): null {
  return null;
}

/** Output schemas live on each step def; this is the convention test helper. */
export type StepOutputSchema = z.ZodType;

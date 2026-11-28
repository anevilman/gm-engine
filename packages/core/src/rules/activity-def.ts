import type { z } from "zod";
import { cannotAct, isActivity, isCreature } from "../location.ts";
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
import { tracing, type Trace } from "../trace.ts";
import { activityStartStep, forbidReason } from "./before/forbid.beforeop.ts";
import { creatureActions } from "./effects.ts";
import { traceCollected } from "./hooks.ts";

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
  applyImmunity?: { immune: boolean; amount: number; value: number; delta: number };
  applyWeakness?: { amount: number; value: number; delta: number };
  applyShieldBlock?: { amount: number; absorbed?: number; damage?: number; hardness?: number; skipped?: boolean };
  applyResistance?: { amount: number; value: number; delta: number };
  applyDamage?: { applied: number; skipped: boolean };
  spendActions?: { spent: number; left: number };
  strikes?: unknown;
  weapon?: unknown;
  formula?: string;
  amount?: number;
  damageType?: string;
  nonlethal?: boolean;
  crit?: boolean;
  traits?: string[];
  mode?: string;
  redirectTo?: unknown;
  encounterOrder?: string[];
  encounterTurnIndex?: number;
  x?: number;
  y?: number;
  offGuard?: boolean;
  dying?: number;
  dc?: number;
  strike?: StrikeTemplate;
  deadly?: { total?: number };
  participants?: string[];
  initiativeStats?: string[];
  mapId?: string;
  /** `rollTable` output. The generate activity reads `entryIndex` on the next step. */
  rollTable?: { ok?: boolean; entryIndex?: number };
  generate?: { ok?: boolean; createdId?: string; output?: string; generatorId?: string; entryIndex?: number };
  generatorId?: string;
  depth?: number;
  hostKind?: "map" | "entity";
  hostId?: string;
  attach?: "loose" | "child" | "unparented" | { ancestor: string };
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

export interface ActivityTargets {
  min: number;
  max: number;
  kind: "creature" | "square";
}

export interface ActivityDef {
  kind: string;
  cost?: ActivityCost;
  traits?: string[];
  requirements?: (q: ActivityQuery) => true | string | { reason: RejectReason; detail: string };
  /** Target shape `legalCommands` reads. Absent means no targets. */
  targets?: ActivityTargets;
  /** Enumerate the actor's strikes as `params.weapon` options. */
  weapons?: "strikes" | "melee";
  /** Offer this activity from `legalCommands` even when the cost is free. */
  offer?: boolean;
  /** Reject this activity off-turn even when the cost is free. End Turn and start-turn. */
  turnBound?: boolean;
  /** Extra param objects `legalCommands` offers, such as a nonlethal Strike. */
  variants?: (q: ActivityQuery) => Record<string, unknown>[];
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
  if (cannotAct(state, entity.id)) {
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

function resolveWeapon(
  strikes: readonly StrikeTemplate[],
  weapon: unknown,
): { ok: true; strike?: StrikeTemplate } | { ok: false; reason: RejectReason; detail: string } {
  if (typeof weapon !== "string") {
    return { ok: true, strike: strikes[0] };
  }
  const want = weapon.toLowerCase();
  const byId = strikes.filter((item) => item.id.toLowerCase() === want);
  if (byId.length === 1) {
    return { ok: true, strike: byId[0] };
  }
  const byName = strikes.filter((item) => item.name.toLowerCase() === want);
  if (byId.length === 0 && byName.length === 1) {
    return { ok: true, strike: byName[0] };
  }
  if (byId.length === 0 && byName.length === 0) {
    return { ok: false, reason: "unknownRef", detail: `unknown strike ${weapon}` };
  }
  return { ok: false, reason: "invariant", detail: `ambiguous strike ${weapon}` };
}

export type ActivityPrepareOk = { ok: true; params: Record<string, unknown> };
export type ActivityPrepareFail = { ok: false; reason: RejectReason; detail: string };

/**
 * Single legality gate used by `launchActivity` and `legalCommands`.
 * Checks existence, turn order, cost, unfinished activity, weapon resolve, requirements,
 * and `forbid` before-hooks on the `startActivity` step. `legalCommands` and `execute` share it.
 */
export function prepareActivity(
  state: WorldState,
  def: ActivityDef,
  args: {
    actor: string;
    targets: readonly string[];
    params?: Record<string, unknown>;
    skipCanAct?: boolean;
    trace?: Trace;
  },
): ActivityPrepareOk | ActivityPrepareFail {
  if (!state.entities[args.actor]) {
    return { ok: false, reason: "unknownRef", detail: `unknown entity ${args.actor}` };
  }
  for (const id of args.targets) {
    if (!state.entities[id]) {
      return { ok: false, reason: "unknownRef", detail: `unknown entity ${id}` };
    }
  }
  const cost = def.cost;
  const free = !cost || "free" in cost;
  const reaction = cost !== undefined && "reaction" in cost;
  if (!args.skipCanAct && !free) {
    const can = actorCanAct(state, args.actor);
    if (!can.ok) {
      return { ok: false, reason: "invariant", detail: can.why };
    }
  }
  const encounter = state.encounter;
  if (encounter) {
    const current = encounter.order[encounter.turnIndex];
    const turnBound = def.turnBound === true;
    if (encounter.order.includes(args.actor) && current !== args.actor && (turnBound || (!reaction && !free))) {
      return { ok: false, reason: "notYourTurn", detail: `${args.actor} is not the current turn` };
    }
  }
  const pay = costPayable(state, args.actor, cost);
  if (!pay.ok) {
    return { ok: false, reason: "noActions", detail: pay.why };
  }
  if (unfinishedTopLevel(state, args.actor)) {
    return { ok: false, reason: "actionPending", detail: `${args.actor} already has an activity in flight` };
  }
  const actorEntity = state.entities[args.actor];
  if (!actorEntity) {
    return { ok: false, reason: "unknownRef", detail: `unknown entity ${args.actor}` };
  }
  const params: Record<string, unknown> = { ...(args.params ?? {}) };
  if (def.weapons && isCreature(actorEntity)) {
    params["strikes"] = actorEntity.fields.strikes;
    const pool =
      def.weapons === "melee" && typeof args.params?.["weapon"] !== "string"
        ? actorEntity.fields.strikes.filter((item) => item.kind === "melee")
        : actorEntity.fields.strikes;
    const picked = resolveWeapon(pool.length > 0 ? pool : actorEntity.fields.strikes, args.params?.["weapon"]);
    if (!picked.ok) {
      return picked;
    }
    if (def.weapons === "melee" && picked.strike && picked.strike.kind !== "melee") {
      return { ok: false, reason: "invariant", detail: "Power Attack requires a melee weapon" };
    }
    if (picked.strike && typeof args.params?.["weapon"] !== "object") {
      params["strike"] = picked.strike;
    }
  }
  if (def.requirements) {
    const query = activityQuery(state, args.actor, args.targets, params);
    if ("ok" in query && query.ok === false) {
      return { ok: false, reason: "invariant", detail: query.why };
    }
    if (!("ok" in query)) {
      const req = def.requirements(query);
      if (req !== true) {
        if (typeof req === "string") {
          return { ok: false, reason: "invariant", detail: req };
        }
        return { ok: false, reason: req.reason, detail: req.detail };
      }
    }
  }
  const start = activityStartStep(def.kind, args.actor, args.targets);
  if (args.trace !== undefined && tracing(args.trace)) {
    traceCollected(args.trace, state, args.actor, start);
  }
  const forbidden = forbidReason(state, args.actor, start, args.trace);
  if (forbidden) {
    return { ok: false, reason: "invariant", detail: forbidden };
  }
  return { ok: true, params };
}

/** Output schemas live on each step def; this is the convention test helper. */
export type StepOutputSchema = z.ZodType;

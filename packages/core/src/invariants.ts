import { carryCycle, conditionValue, hasCondition } from "./location.ts";
import { applyPatches, recordSet, type RecordedPatch } from "./patch.ts";
import { validateEntity, validateMapNode } from "./state.ts";
import {
  WORLD_MAP_ID,
  type ConditionInstance,
  type Entity,
  type MapNode,
  type Patch,
  type RejectReason,
  type WorldState,
} from "./types.ts";

type CreatureEntity = Extract<Entity, { kind: "pc" | "npc" | "creature" }>;

export interface HardFailure {
  ok: false;
  reason: RejectReason;
  detail: string;
}

export interface SoftFix {
  type: string;
  payload: unknown;
  patches: Patch[];
  inversePatches: Patch[];
}

function fail(reason: RejectReason, detail: string): HardFailure {
  return { ok: false, reason, detail };
}

/** Hard checks. Soft consequences are produced separately by `nextSoftFix`. */
export function hardInvariants(state: WorldState): { ok: true } | HardFailure {
  const world = state.maps[WORLD_MAP_ID];
  if (!world) {
    return fail("invariant", "missing world root");
  }
  if (world.parentId !== null) {
    return fail("invariant", "world root cannot have a parent");
  }
  if (world.kind !== "region") {
    return fail("invariant", "world root must be a region");
  }
  if (world.grid) {
    return fail("invariant", "world root is theater-of-mind");
  }

  let roots = 0;
  for (const map of Object.values(state.maps)) {
    const checked = validateMapNode(map);
    if (!checked.ok) {
      return fail("schema", checked.detail);
    }
    if (map.parentId === null) {
      roots += 1;
      if (map.id !== WORLD_MAP_ID) {
        return fail("invariant", `map ${map.id} is an extra root`);
      }
    } else if (!state.maps[map.parentId]) {
      return fail("unknownRef", `map ${map.id} parent ${map.parentId} does not exist`);
    }
    const seen = new Set<string>();
    let current: string | null = map.id;
    while (current !== null) {
      if (seen.has(current)) {
        return fail("mapCycle", `map cycle involving ${current}`);
      }
      seen.add(current);
      const node: MapNode | undefined = state.maps[current];
      if (!node) {
        return fail("unknownRef", `missing map ${current}`);
      }
      current = node.parentId;
    }
  }
  if (roots !== 1) {
    return fail("invariant", "the map tree must have exactly one root");
  }

  for (const entity of Object.values(state.entities)) {
    const checked = validateEntity(entity);
    if (!checked.ok) {
      return fail("schema", checked.detail);
    }
    if (entity.location.kind === "map") {
      const map = state.maps[entity.location.mapId];
      if (!map) {
        return fail("unknownRef", `entity ${entity.id} is on unknown map ${entity.location.mapId}`);
      }
      if (entity.location.at) {
        if (!map.grid) {
          return fail("illegalMove", `entity ${entity.id} has coordinates on a theater-of-mind map`);
        }
        const { x, y } = entity.location.at;
        if (x < 0 || y < 0 || x >= map.grid.cols || y >= map.grid.rows) {
          return fail("illegalMove", `entity ${entity.id} is outside the grid`);
        }
      }
    } else {
      if (entity.location.by === entity.id || carryCycle(state, entity.id)) {
        return fail("invariant", `entity ${entity.id} is carried by itself`);
      }
      if (!state.entities[entity.location.by]) {
        return fail("unknownRef", `entity ${entity.id} is carried by unknown entity ${entity.location.by}`);
      }
    }
    if (entity.kind !== "item" && entity.kind !== "feature" && entity.fields.hp.current < 0) {
      return fail("invariant", `entity ${entity.id} hp.current is below 0`);
    }
  }

  if (state.encounter) {
    if (!state.maps[state.encounter.mapId]) {
      return fail("unknownRef", `encounter map ${state.encounter.mapId} does not exist`);
    }
    for (const id of state.encounter.order) {
      if (!state.entities[id]) {
        return fail("unknownRef", `encounter participant ${id} does not exist`);
      }
    }
  }

  return { ok: true };
}

function withCondition(conditions: readonly ConditionInstance[], slug: ConditionInstance["slug"], value?: number): ConditionInstance[] {
  const next: ConditionInstance = value === undefined ? { slug } : { slug, value };
  const index = conditions.findIndex((condition) => condition.slug === slug);
  if (index === -1) {
    return [...conditions, next];
  }
  const copy = conditions.slice();
  const prev = copy[index];
  copy[index] = { ...prev, ...next };
  return copy;
}

function conditionFix(state: WorldState, entity: Entity, conditions: ConditionInstance[], type: string, payload: unknown): SoftFix {
  const recorded = recordSet(state, ["entities", entity.id, "fields", "conditions"], conditions);
  return {
    type,
    payload,
    patches: [recorded.patch],
    inversePatches: [recorded.inverse],
  };
}

function one(recorded: RecordedPatch, type: string, payload: unknown): SoftFix {
  return { type, payload, patches: [recorded.patch], inversePatches: [recorded.inverse] };
}

function creatureList(state: WorldState): CreatureEntity[] {
  return Object.values(state.entities).filter(
    (entity): entity is CreatureEntity =>
      entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature",
  );
}

/** The next derived consequence, or null when the state is stable. */
export function nextSoftFix(state: WorldState): SoftFix | null {
  for (const entity of creatureList(state)) {
    if (entity.fields.hp.temp < 0) {
      const recorded = recordSet(state, ["entities", entity.id, "fields", "hp", "temp"], 0);
      return one(recorded, "fieldsPatched", {
        kind: "fieldsPatched",
        id: entity.id,
        reason: "temp-hp",
      });
    }
  }

  for (const entity of creatureList(state)) {
    if (hasCondition(entity, "dead")) {
      continue;
    }
    if (entity.fields.hp.current > 0) {
      continue;
    }
    if (entity.kind === "pc") {
      const wounded = conditionValue(entity, "wounded") ?? 0;
      let conditions = entity.fields.conditions;
      let changed = false;
      if (conditionValue(entity, "dying") === undefined) {
        conditions = withCondition(conditions, "dying", 1 + wounded);
        changed = true;
      }
      if (!hasCondition(entity, "unconscious")) {
        conditions = withCondition(conditions, "unconscious");
        changed = true;
      }
      if (changed) {
        return conditionFix(state, entity, conditions, "fieldsPatched", {
          kind: "fieldsPatched",
          id: entity.id,
          reason: "hp-zero",
        });
      }
    } else {
      const conditions = withCondition(entity.fields.conditions, "dead");
      return conditionFix(state, entity, conditions, "died", { kind: "died", target: entity.id });
    }
  }

  for (const entity of creatureList(state)) {
    if (entity.kind !== "pc" || hasCondition(entity, "dead")) {
      continue;
    }
    const dying = conditionValue(entity, "dying");
    if (dying === undefined) {
      continue;
    }
    const doomed = conditionValue(entity, "doomed") ?? 0;
    if (dying >= 4 - doomed) {
      const conditions = withCondition(entity.fields.conditions, "dead");
      return conditionFix(state, entity, conditions, "died", {
        kind: "died",
        target: entity.id,
        reason: "dying-threshold",
      });
    }
  }

  const encounter = state.encounter;
  if (encounter) {
    const dead = new Set(
      encounter.order.filter((id) => {
        const entity = state.entities[id];
        return entity !== undefined && hasCondition(entity, "dead");
      }),
    );
    if (dead.size > 0) {
      const removedBefore = encounter.order.slice(0, encounter.turnIndex).filter((id) => dead.has(id)).length;
      const order = encounter.order.filter((id) => !dead.has(id));
      let turnIndex = encounter.turnIndex - removedBefore;
      if (order.length === 0) {
        turnIndex = 0;
      } else if (turnIndex >= order.length) {
        turnIndex = 0;
      } else if (turnIndex < 0) {
        turnIndex = 0;
      }
      const orderPatch = recordSet(state, ["encounter", "order"], order);
      const indexPatch = recordSet({ ...state, encounter: { ...encounter, order } }, ["encounter", "turnIndex"], turnIndex);
      return {
        type: "fieldsPatched",
        payload: { kind: "fieldsPatched", id: "encounter", reason: "dead-out-of-initiative" },
        patches: [orderPatch.patch, indexPatch.patch],
        inversePatches: [orderPatch.inverse, indexPatch.inverse],
      };
    }
    if (encounter.turn.actionsLeft > 3) {
      const recorded = recordSet(state, ["encounter", "turn", "actionsLeft"], 3);
      return one(recorded, "fieldsPatched", {
        kind: "fieldsPatched",
        id: "encounter",
        reason: "clamp-actions",
      });
    }
  }

  return null;
}

/** Apply soft fixes until stable. Used by tests that call the invariant loop directly. */
export function applySoftFixes(state: WorldState, maxSteps = 8): { state: WorldState; fixes: SoftFix[] } {
  let cursor = state;
  const fixes: SoftFix[] = [];
  for (let i = 0; i < maxSteps; i += 1) {
    const fix = nextSoftFix(cursor);
    if (!fix) {
      break;
    }
    cursor = applyPatches(cursor, fix.patches);
    fixes.push(fix);
  }
  return { state: cursor, fixes };
}

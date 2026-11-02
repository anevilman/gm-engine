import { carryCycle } from "./location.ts";
import { validateEntity, validateMapNode } from "./state.ts";
import {
  WORLD_MAP_ID,
  type Entity,
  type MapNode,
  type RejectReason,
  type WorldState,
} from "./types.ts";

export interface HardFailure {
  ok: false;
  reason: RejectReason;
  detail: string;
}

function fail(reason: RejectReason, detail: string): HardFailure {
  return { ok: false, reason, detail };
}

/**
 * Hard checks. They only reject; they never write. Soft clamps (temp HP, dying,
 * dead, actionsLeft) were M1 `nextSoftFix` and are gone: temp HP / actionsLeft
 * are reject-only here, and 0-HP / dying consequences fire on the event that
 * caused them.
 */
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
    if (entity.kind !== "item" && entity.kind !== "feature" && entity.kind !== "activity") {
      if (entity.fields.hp.current < 0) {
        return fail("invariant", `entity ${entity.id} hp.current is below 0`);
      }
      if (entity.fields.hp.temp < 0) {
        return fail("invariant", `entity ${entity.id} hp.temp is below 0`);
      }
      const actions = entity.fields.actions;
      if (actions !== undefined) {
        if (!Number.isInteger(actions.left) || actions.left < 0 || actions.left > 3) {
          return fail("invariant", `entity ${entity.id} actions.left must be 0..3, got ${actions.left}`);
        }
      }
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
    const actionsLeft = state.encounter.turn.actionsLeft;
    if (!Number.isInteger(actionsLeft) || actionsLeft < 0 || actionsLeft > 3) {
      return fail("invariant", `encounter turn.actionsLeft must be 0..3, got ${actionsLeft}`);
    }
  }

  return { ok: true };
}

export type { Entity };

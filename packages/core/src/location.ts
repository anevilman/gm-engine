import type { CreatureEntity, Entity, EntityId, Location, MapId, RejectReason, WorldState } from "./types.ts";
import { hasTag } from "./rules/hooks.ts";

export interface LocReject {
  reason: RejectReason;
  detail: string;
}

export function resolveMapId(state: WorldState, entityId: string): MapId | null {
  const seen = new Set<string>();
  let current: string | undefined = entityId;
  while (current !== undefined) {
    if (seen.has(current)) {
      return null;
    }
    seen.add(current);
    const entity: Entity | undefined = state.entities[current];
    if (!entity) {
      return null;
    }
    if (entity.location.kind === "map") {
      return entity.location.mapId;
    }
    current = entity.location.by;
  }
  return null;
}

export function validateLocation(state: WorldState, location: Location, selfId?: string): LocReject | null {
  if (location.kind === "map") {
    const map = state.maps[location.mapId];
    if (!map) {
      return { reason: "unknownRef", detail: `unknown map ${location.mapId}` };
    }
    if (location.at) {
      if (!map.grid) {
        return { reason: "illegalMove", detail: "coordinates require a gridded map" };
      }
      const { x, y } = location.at;
      if (x < 0 || y < 0 || x >= map.grid.cols || y >= map.grid.rows) {
        return { reason: "illegalMove", detail: `square ${x},${y} is outside the grid` };
      }
      if (map.grid.blocked.some((square) => square.x === x && square.y === y)) {
        return { reason: "illegalMove", detail: `square ${x},${y} is blocked` };
      }
    }
    return null;
  }
  if (selfId !== undefined && location.by === selfId) {
    return { reason: "invariant", detail: "an entity cannot carry itself" };
  }
  if (!state.entities[location.by]) {
    return { reason: "unknownRef", detail: `unknown carrier ${location.by}` };
  }
  return null;
}

export function carryCycle(state: WorldState, startId: string): boolean {
  const seen = new Set<string>();
  let current = startId;
  while (true) {
    const entity = state.entities[current];
    if (!entity || entity.location.kind !== "carried") {
      return false;
    }
    const next: string = entity.location.by;
    if (next === current || seen.has(next)) {
      return true;
    }
    seen.add(current);
    if (!state.entities[next]) {
      return false;
    }
    current = next;
  }
}

export function isCreature(entity: Entity): entity is CreatureEntity {
  return entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature";
}

export function isActivity(entity: Entity): entity is import("./types.ts").ActivityEntity {
  return entity.kind === "activity";
}

export function bearerEffects(entity: Entity): import("./types.ts").EffectInstance[] {
  if (entity.kind === "activity") {
    return [];
  }
  return entity.fields.effects ?? [];
}

export function hasEffect(entity: Entity, slug: string): boolean {
  if (!isCreature(entity)) {
    return false;
  }
  return entity.fields.effects.some((effect) => effect.slug === slug);
}

export function effectValue(entity: Entity, slug: string): number | undefined {
  if (!isCreature(entity)) {
    return undefined;
  }
  return entity.fields.effects.find((effect) => effect.slug === slug)?.value;
}

export function attributeOf(entity: Entity, slug: string): number | boolean | undefined {
  if (!isCreature(entity)) {
    return undefined;
  }
  return entity.fields.attributes?.[slug];
}

export function hasAttribute(entity: Entity, slug: string): boolean {
  const value = attributeOf(entity, slug);
  if (value === true) {
    return true;
  }
  return typeof value === "number" && value > 0;
}

export function attributeNumber(entity: Entity, slug: string): number {
  const value = attributeOf(entity, slug);
  if (typeof value === "number") {
    return value;
  }
  return value === true ? 1 : 0;
}

/** Cannot take part in play. The tag is derived from hook data, not stored. */
export function cannotAct(state: WorldState, entityId: string): boolean {
  return hasTag(state, entityId, "cannot-act");
}

export function perceiversFor(
  state: WorldState,
  mapIds: readonly string[],
  actorEntityId: string | undefined,
  gmOnly: boolean,
): EntityId[] {
  if (gmOnly) {
    return [];
  }
  const focus = new Set(mapIds);
  const ids = new Set<string>();
  for (const entity of Object.values(state.entities)) {
    const map = resolveMapId(state, entity.id);
    if (map !== null && focus.has(map) && !hasTag(state, entity.id, "no-perception") && !isActivity(entity)) {
      ids.add(entity.id);
    }
  }
  if (actorEntityId !== undefined && state.entities[actorEntityId]) {
    ids.add(actorEntityId);
  }
  return [...ids].sort() as EntityId[];
}

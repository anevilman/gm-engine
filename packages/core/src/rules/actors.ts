import { isCreature } from "../location.ts";
import type { CreatureEntity, WorldState } from "../types.ts";

export function creatureOf(state: WorldState, id: string): CreatureEntity | undefined {
  const entity = state.entities[id];
  if (!entity || !isCreature(entity)) {
    return undefined;
  }
  return entity;
}

export function bearerExists(state: WorldState, id: string): boolean {
  return state.entities[id] !== undefined || state.maps[id] !== undefined;
}

export function requireCreature(state: WorldState, id: string): { ok: true } | { ok: false; why: string } {
  if (!creatureOf(state, id)) {
    return { ok: false, why: `no creature ${id}` };
  }
  return { ok: true };
}

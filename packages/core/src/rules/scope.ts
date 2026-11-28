import { isCreature, resolveMapId } from "../location.ts";
import type { EffectInstance, Hook, HookReach, WorldState } from "../types.ts";

/**
 * How far a carry walk descends. Depth 1 is carried directly by the root.
 * Depth N is reached; depth N+1 is not. BFS, children sorted by entity id.
 */
export const MAX_CARRY_DEPTH = 4;

/**
 * Why a bearer showed up in one involved entity's walk.
 *   self        step 1, the involved entity
 *   carried     step 2, carried by that entity (any depth ≤ N)
 *   mapEntity   step 3, another top-level entity on the same map
 *   mapCarried  step 3, carried by one of those entities
 *   map         step 4, the resolved map
 *   ancestor    step 5, a parent map up to World
 */
export type ScopeVia = "self" | "carried" | "mapEntity" | "mapCarried" | "map" | "ancestor";

export interface ScopeBearer {
  kind: "entity" | "map";
  id: string;
  via: ScopeVia;
  depth?: number;
}

export interface Collected<T extends Hook = Hook> {
  /** Bearer id. Kept so older call sites still compile. */
  entityId: string;
  bearer: { kind: "entity" | "map"; id: string };
  /** Involved entity this hook was collected for. `when.self` compares against this, not the bearer. */
  appliesTo: string;
  /**
   * Every involved entity this hook reached (first = `appliesTo`). A map or aura
   * hook reached from both actor and target is collected once (deduped) but
   * `when.self` checks this whole list.
   */
  appliesToAll: string[];
  effect: EffectInstance;
  hook: T;
  hookIndex: number;
}

function byId(a: { id: string }, b: { id: string }): number {
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

function carriedChildren(state: WorldState, id: string): { id: string }[] {
  return Object.values(state.entities)
    .filter((entity) => entity.location.kind === "carried" && entity.location.by === id)
    .sort(byId);
}

/**
 * Breadth-first carry walk. Each level's children are sorted by entity id
 * and enqueued in that order, so the result is deterministic.
 */
function carryFrom(state: WorldState, rootId: string, via: "carried" | "mapCarried"): ScopeBearer[] {
  const out: ScopeBearer[] = [];
  const seen = new Set<string>([rootId]);
  let level = carriedChildren(state, rootId).map((child) => ({ id: child.id, depth: 1 }));
  while (level.length > 0) {
    const next: { id: string; depth: number }[] = [];
    for (const node of level) {
      if (node.depth > MAX_CARRY_DEPTH || seen.has(node.id)) {
        continue;
      }
      seen.add(node.id);
      out.push({ kind: "entity", id: node.id, via, depth: node.depth });
      for (const child of carriedChildren(state, node.id)) {
        if (!seen.has(child.id)) {
          next.push({ id: child.id, depth: node.depth + 1 });
        }
      }
    }
    level = next;
  }
  return out;
}

/**
 * Bradley's collection walk for one involved entity E.
 * Entities with no resolved map skip steps 3–5.
 */
export function scopeWalk(state: WorldState, entityId: string): ScopeBearer[] {
  if (!state.entities[entityId]) {
    return [];
  }
  const out: ScopeBearer[] = [{ kind: "entity", id: entityId, via: "self" }];
  out.push(...carryFrom(state, entityId, "carried"));
  const mapId = resolveMapId(state, entityId);
  if (!mapId || !state.maps[mapId]) {
    return out;
  }
  const others = Object.values(state.entities)
    .filter((entity) => entity.id !== entityId && entity.location.kind === "map" && entity.location.mapId === mapId)
    .sort(byId);
  for (const other of others) {
    out.push({ kind: "entity", id: other.id, via: "mapEntity" });
    out.push(...carryFrom(state, other.id, "mapCarried"));
  }
  out.push({ kind: "map", id: mapId, via: "map" });
  const seenMaps = new Set<string>([mapId]);
  let parent = state.maps[mapId]?.parentMapId ?? null;
  while (parent) {
    if (seenMaps.has(parent) || !state.maps[parent]) {
      break;
    }
    seenMaps.add(parent);
    out.push({ kind: "map", id: parent, via: "ancestor" });
    parent = state.maps[parent]?.parentMapId ?? null;
  }
  return out;
}

function effectsOn(state: WorldState, bearer: ScopeBearer): EffectInstance[] {
  if (bearer.kind === "map") {
    return state.maps[bearer.id]?.effects ?? [];
  }
  const entity = state.entities[bearer.id];
  if (!entity) {
    return [];
  }
  if (isCreature(entity)) {
    return entity.fields.effects;
  }
  if (entity.kind === "activity") {
    return [];
  }
  return entity.fields.effects ?? [];
}

function sameMap(state: WorldState, entityId: string, bearer: ScopeBearer): boolean {
  const mapId = resolveMapId(state, entityId);
  if (!mapId) {
    return false;
  }
  if (bearer.kind === "map") {
    return bearer.id === mapId;
  }
  return resolveMapId(state, bearer.id) === mapId;
}

/** Reach test for one bearer position in E's walk. Absent reach is `"self"`. */
export function reachAdmits(reach: HookReach | undefined, entityId: string, bearer: ScopeBearer, onSameMap: boolean): boolean {
  const mode = reach ?? "self";
  if (mode === "self") {
    return bearer.kind === "entity" && bearer.id === entityId;
  }
  if (mode === "carrier") {
    return bearer.via === "carried";
  }
  if (mode === "map") {
    if (bearer.via === "map" || bearer.via === "ancestor") {
      return true;
    }
    if (!onSameMap) {
      return false;
    }
    return bearer.via === "self" || bearer.via === "carried" || bearer.via === "mapEntity" || bearer.via === "mapCarried";
  }
  if (!onSameMap || bearer.kind !== "entity") {
    return false;
  }
  return bearer.via === "self" || bearer.via === "carried" || bearer.via === "mapEntity" || bearer.via === "mapCarried";
}

/**
 * Hooks that apply to the involved entities, in walk order.
 * Dedupe key is (bearer kind, bearer id, effect id, hook index).
 * Any existing entity may be a walk root (a step target that is an item).
 * A sword is also reached from its wielder. Map ids are not roots; map
 * bearers show up in steps 4–5 of an entity's walk.
 */
export function collectHooks(state: WorldState, involved: readonly string[]): Collected[] {
  const out: Collected[] = [];
  const seen = new Map<string, Collected>();
  for (const entityId of involved) {
    const entity = state.entities[entityId];
    if (!entity) {
      continue;
    }
    for (const bearer of scopeWalk(state, entityId)) {
      const onSameMap = sameMap(state, entityId, bearer);
      const effects = effectsOn(state, bearer);
      for (const effect of effects) {
        effect.hooks.forEach((hook, hookIndex) => {
          if (!reachAdmits(hook.reach, entityId, bearer, onSameMap)) {
            return;
          }
          const key = `${bearer.kind}:${bearer.id}:${effect.id}:${hookIndex}`;
          const prior = seen.get(key);
          if (prior) {
            if (!prior.appliesToAll.includes(entityId)) {
              prior.appliesToAll.push(entityId);
            }
            return;
          }
          const row: Collected = {
            entityId: bearer.id,
            bearer: { kind: bearer.kind, id: bearer.id },
            appliesTo: entityId,
            appliesToAll: [entityId],
            effect,
            hook,
            hookIndex,
          };
          seen.set(key, row);
          out.push(row);
        });
      }
    }
  }
  return out;
}

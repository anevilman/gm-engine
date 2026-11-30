import { mapChildren } from "@gm-engine/core";
import type { Entity, RngState, WorldState } from "@gm-engine/core";
import { int } from "@gm-engine/core";
import type { LinkRule } from "./rules.ts";

/** Placement and each relationship type offer at most this many candidates. */
export const CANDIDATE_LIMIT = 12;

export interface CandidateView {
  id: string;
  kind: "map" | "entity";
  tags: string[];
  parentId?: string;
  description?: string;
  prompt?: string;
  name?: string;
  /** Link types this candidate can fill. Omitted for placement. */
  types?: string[];
}

function tagsOf(tags: readonly string[] | undefined): string[] {
  return tags ? [...tags] : [];
}

function anyTag(have: readonly string[], want: readonly string[]): boolean {
  if (want.length === 0) {
    return true;
  }
  return want.some((tag) => have.includes(tag));
}

/** Maps and entities under `id` (not including `id`). */
export function descendantIds(state: WorldState, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [...mapChildren(state, id)];
  while (stack.length > 0) {
    const next = stack.pop();
    if (!next || out.has(next)) {
      continue;
    }
    out.add(next);
    stack.push(...mapChildren(state, next));
  }
  for (const entity of Object.values(state.entities)) {
    if (entity.kind === "activity" || entity.location.kind !== "carried") {
      continue;
    }
    let carrier: string | undefined = entity.location.by;
    const seen = new Set<string>();
    while (carrier && !seen.has(carrier)) {
      if (carrier === id || out.has(carrier)) {
        out.add(entity.id);
        break;
      }
      seen.add(carrier);
      const parent: Entity | undefined = state.entities[carrier];
      carrier = parent && parent.location.kind === "carried" ? parent.location.by : undefined;
    }
  }
  return out;
}

function gmName(record: { name: string; nameFromGm?: true; pins?: string[] }): string | undefined {
  const pinned = record.pins?.some((pin) => pin === "name" || pin.startsWith("name."));
  if ((record.nameFromGm === true || pinned) && record.name.trim().length > 0) {
    return record.name;
  }
  return undefined;
}

function mapView(state: WorldState, id: string): CandidateView | undefined {
  const map = state.maps[id];
  if (!map || map.unplaced === true) {
    return undefined;
  }
  const name = gmName(map);
  return {
    id,
    kind: "map",
    tags: tagsOf(map.generationTags),
    ...(map.parentMapId ? { parentId: map.parentMapId } : {}),
    ...(map.description?.trim() ? { description: map.description } : {}),
    ...(map.prompt?.trim() ? { prompt: map.prompt } : {}),
    ...(name ? { name } : {}),
  };
}

function entityView(state: WorldState, id: string): CandidateView | undefined {
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    return undefined;
  }
  const name = gmName(entity);
  const parentId = entity.location.kind === "map" ? entity.location.mapId : undefined;
  return {
    id,
    kind: "entity",
    tags: tagsOf(entity.generationTags),
    ...(parentId ? { parentId } : {}),
    ...(entity.description?.trim() ? { description: entity.description } : {}),
    ...(entity.prompt?.trim() ? { prompt: entity.prompt } : {}),
    ...(name ? { name } : {}),
  };
}

/**
 * Placed maps that match `looseTags` (any tag, or every placed map when the list is absent),
 * excluding `selfId` and its descendants. Sorted by id. Not yet trimmed.
 */
export function placementCandidateIds(state: WorldState, selfId: string, looseTags: readonly string[] | undefined): string[] {
  const exclude = descendantIds(state, selfId);
  exclude.add(selfId);
  const want = looseTags ?? [];
  return Object.values(state.maps)
    .filter((map) => map.unplaced !== true && !exclude.has(map.id) && anyTag(tagsOf(map.generationTags), want))
    .map((map) => map.id)
    .sort();
}

export function targetsForRule(state: WorldState, selfId: string, rule: LinkRule): string[] {
  const exclude = descendantIds(state, selfId);
  exclude.add(selfId);
  if (rule.targetKind === "map") {
    return Object.values(state.maps)
      .filter((map) => map.unplaced !== true && !exclude.has(map.id) && anyTag(tagsOf(map.generationTags), rule.targetTags))
      .map((map) => map.id)
      .sort();
  }
  return Object.values(state.entities)
    .filter((entity) => entity.kind !== "activity" && !exclude.has(entity.id) && anyTag(tagsOf(entity.generationTags), rule.targetTags))
    .map((entity) => entity.id)
    .sort();
}

/** Seeded partial shuffle. The kept ids are sorted. The same rng and ids return the same list. */
export function trimCandidateIds(rng: RngState, ids: readonly string[], limit = CANDIDATE_LIMIT): { ids: string[]; rng: RngState } {
  const copy = [...ids];
  if (copy.length <= limit) {
    return { ids: copy.sort(), rng };
  }
  let cursor = rng;
  for (let i = 0; i < limit; i += 1) {
    const span = copy.length - i;
    const rolled = int(cursor, span);
    cursor = rolled.rng;
    const j = i + rolled.value - 1;
    const swap = copy[i];
    copy[i] = copy[j] ?? copy[i]!;
    copy[j] = swap ?? copy[j]!;
  }
  return { ids: copy.slice(0, limit).sort(), rng: cursor };
}

export function candidateViews(state: WorldState, ids: readonly string[], typesById?: ReadonlyMap<string, string[]>): CandidateView[] {
  const views: CandidateView[] = [];
  for (const id of ids) {
    const view = mapView(state, id) ?? entityView(state, id);
    if (!view) {
      continue;
    }
    const types = typesById?.get(id);
    views.push(types && types.length > 0 ? { ...view, types } : view);
  }
  return views;
}

export function itemView(state: WorldState, id: string): CandidateView | undefined {
  const map = state.maps[id];
  if (map) {
    const name = gmName(map);
    return {
      id,
      kind: "map",
      tags: tagsOf(map.generationTags),
      ...(map.parentMapId ? { parentId: map.parentMapId } : {}),
      ...(map.description?.trim() ? { description: map.description } : {}),
      ...(map.prompt?.trim() ? { prompt: map.prompt } : {}),
      ...(name ? { name } : {}),
    };
  }
  return entityView(state, id);
}

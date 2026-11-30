import { mapChildren, type Entity, type MapNode, type WorldState } from "@gm-engine/core";

/**
 * A generated map or entity: the detail pass names and describes these.
 * Hand-made combat tokens with no generation mark are left alone.
 */
export function isDetailTarget(record: MapNode | Entity): boolean {
  if ("kind" in record && record.kind === "activity") {
    return false;
  }
  return Boolean(
    record.sourceGeneratorId ||
      (record.generationTags && record.generationTags.length > 0) ||
      (record.prompt && record.prompt.trim().length > 0) ||
      record.unplaced === true ||
      (record.looseTags && record.looseTags.length > 0) ||
      (record.pendingGenerators && record.pendingGenerators.length > 0),
  );
}

/**
 * Parents before children, starting at `worldMapId`.
 * On each map: the map, then placed entities on it, then child maps.
 * Loose and unplaced items come last. Among those, a placed parent is already done,
 * and an unplaced parent is emitted before its child.
 */
export function detailOrder(state: WorldState): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) {
      return;
    }
    const map = state.maps[id];
    const entity = state.entities[id];
    const record = map ?? entity;
    if (!record || (!map && entity?.kind === "activity") || !isDetailTarget(record)) {
      return;
    }
    seen.add(id);
    ordered.push(id);
  };
  const walked = new Set<string>();
  const walk = (mapId: string) => {
    if (walked.has(mapId) || !state.maps[mapId]) {
      return;
    }
    walked.add(mapId);
    add(mapId);
    for (const entity of placedEntities(state, mapId)) {
      add(entity.id);
    }
    for (const child of mapChildren(state, mapId)) {
      walk(child);
    }
  };
  walk(state.worldMapId);

  const rest = new Set<string>();
  for (const map of Object.values(state.maps)) {
    if (!seen.has(map.id) && isDetailTarget(map)) {
      rest.add(map.id);
    }
  }
  for (const entity of Object.values(state.entities)) {
    if (entity.kind !== "activity" && !seen.has(entity.id) && isDetailTarget(entity)) {
      rest.add(entity.id);
    }
  }
  let guard = rest.size + 1;
  while (rest.size > 0 && guard > 0) {
    guard -= 1;
    const ready = [...rest]
      .filter((id) => {
        const parent = hostMapId(state, id);
        return parent === undefined || !rest.has(parent);
      })
      .sort();
    const batch = ready.length > 0 ? ready : [...rest].sort();
    for (const id of batch) {
      add(id);
      rest.delete(id);
    }
    if (ready.length === 0) {
      break;
    }
  }
  return ordered;
}

export function placedEntities(state: WorldState, mapId: string): Entity[] {
  return Object.values(state.entities)
    .filter(
      (entity) =>
        entity.kind !== "activity" &&
        entity.unplaced !== true &&
        entity.location.kind === "map" &&
        entity.location.mapId === mapId,
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Map this item hangs from. Unplaced entities prefer a `parent` link. */
export function hostMapId(state: WorldState, id: string): string | undefined {
  const map = state.maps[id];
  if (map) {
    return map.parentMapId ?? undefined;
  }
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    return undefined;
  }
  if (entity.unplaced) {
    const link = (state.links ?? []).find((row) => row.sourceId === id && row.type === "parent" && state.maps[row.targetId]);
    if (link) {
      return link.targetId;
    }
  }
  if (entity.location.kind === "map") {
    return entity.location.mapId;
  }
  const carrier = state.entities[entity.location.by];
  if (carrier && carrier.kind !== "activity" && carrier.location.kind === "map") {
    return carrier.location.mapId;
  }
  return undefined;
}

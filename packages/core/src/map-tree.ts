/** Why a map cannot become `campaign.worldMapId`. Null means the checks pass. */
export function campaignRootProblem(map: { parentMapId: string | null; kind: string; grid?: unknown }): string | null {
  if (map.parentMapId !== null) {
    return "the campaign root cannot have a parent";
  }
  if (map.kind !== "region") {
    return "the campaign root must be a region";
  }
  if (map.grid) {
    return "the campaign root is theater-of-mind";
  }
  return null;
}

/** A map the projection can order. `children` is not a field. */
type OrderedMap = {
  id: string;
  parentMapId: string | null;
  linkSeq?: number;
};

/** Next `linkSeq`. Create and move assign this so sibling order follows those events. */
export function nextLinkSeq(state: { maps: Record<string, OrderedMap> }): number {
  let max = 0;
  for (const map of Object.values(state.maps)) {
    const seq = map.linkSeq ?? 0;
    if (seq > max) {
      max = seq;
    }
  }
  return max + 1;
}

/**
 * Child map ids under `mapId`, in create/move order.
 * Derived from `parentMapId` and `linkSeq`. Not stored on the map and not written as its own event field.
 */
export function mapChildren(state: { maps: Record<string, OrderedMap> }, mapId: string): string[] {
  return Object.values(state.maps)
    .filter((map) => map.parentMapId === mapId)
    .sort((a, b) => {
      const bySeq = (a.linkSeq ?? 0) - (b.linkSeq ?? 0);
      if (bySeq !== 0) {
        return bySeq;
      }
      if (a.id < b.id) {
        return -1;
      }
      if (a.id > b.id) {
        return 1;
      }
      return 0;
    })
    .map((map) => map.id);
}

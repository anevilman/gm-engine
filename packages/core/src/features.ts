import type { FeatureAttribute, WorldState } from "./types.ts";

/** A generator whose entries all append features and create nothing. */
export function isAttributeTable(table: { entries: readonly { output: string }[] }): boolean {
  return table.entries.length > 0 && table.entries.every((entry) => entry.output === "attribute");
}

export function eachFeature(state: WorldState, visit: (feature: FeatureAttribute) => void): void {
  for (const map of Object.values(state.maps)) {
    for (const feature of map.features ?? []) {
      visit(feature);
    }
  }
  for (const entity of Object.values(state.entities)) {
    if (entity.kind === "activity") {
      continue;
    }
    for (const feature of entity.features ?? []) {
      visit(feature);
    }
  }
}

/** Next `fea_<n>`. The number is one past the highest id already stored. */
export function nextFeatureId(state: WorldState): string {
  let max = 0;
  eachFeature(state, (feature) => {
    const match = /^fea_(\d+)$/.exec(feature.id);
    const n = match?.[1] ? Number(match[1]) : 0;
    if (Number.isInteger(n) && n > max) {
      max = n;
    }
  });
  return `fea_${max + 1}`;
}

export type FeatureHost = {
  kind: "map" | "entity";
  id: string;
  features: FeatureAttribute[];
};

export function lookupFeatureHost(
  state: WorldState,
  id: string,
): { ok: true; host: FeatureHost } | { ok: false; reason: "unknownRef" | "schema"; detail: string } {
  const map = state.maps[id];
  const entity = state.entities[id];
  if (map && entity) {
    return { ok: false, reason: "schema", detail: `id ${id} is both a map and an entity` };
  }
  if (map) {
    return { ok: true, host: { kind: "map", id, features: map.features ?? [] } };
  }
  if (!entity) {
    return { ok: false, reason: "unknownRef", detail: `unknown map or entity ${id}` };
  }
  if (entity.kind === "activity") {
    return { ok: false, reason: "schema", detail: "activities have no features" };
  }
  return { ok: true, host: { kind: "entity", id, features: entity.features ?? [] } };
}

export function featuresPath(kind: "map" | "entity", id: string): string[] {
  return kind === "map" ? ["maps", id, "features"] : ["entities", id, "features"];
}

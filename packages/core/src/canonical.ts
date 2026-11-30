import {
  SCHEMA_VERSION,
  type CampaignPending,
  type CreatureFields,
  type EffectInstance,
  type RecordVisibility,
  type WorldState,
} from "./types.ts";

function fillNarrative<T extends { prompt?: string; description?: string; generationTags?: string[]; visibility?: RecordVisibility }>(
  value: T,
): T & { prompt: string; description: string; generationTags: string[]; visibility: RecordVisibility } {
  return {
    ...value,
    prompt: value.prompt ?? "",
    description: value.description ?? "",
    generationTags: value.generationTags ?? [],
    visibility: value.visibility ?? "all",
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value !== null && typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child !== undefined) {
        out[key] = canonicalize(child);
      }
    }
    return out;
  }
  return value;
}

/** Stable JSON for projection equality. Object keys are sorted; `undefined` is dropped. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function withEffects<T extends { effects?: EffectInstance[] }>(fields: T): T & { effects: EffectInstance[] } {
  if (fields.effects) {
    return fields as T & { effects: EffectInstance[] };
  }
  return { ...fields, effects: [] };
}

function withAttributes(fields: CreatureFields): CreatureFields {
  if (fields.attributes) {
    return fields;
  }
  return { ...fields, attributes: {} };
}

/** Items, features and maps from older logs have no effects list. Fill []. */
function fillBearerEffects(state: WorldState): WorldState {
  const entities: WorldState["entities"] = {};
  for (const [id, entity] of Object.entries(state.entities)) {
    if (entity.kind === "item") {
      entities[id] = { ...entity, fields: withEffects(entity.fields) };
    } else if (entity.kind === "feature") {
      entities[id] = { ...entity, fields: withEffects(entity.fields) };
    } else if (entity.kind === "activity") {
      entities[id] = entity;
    } else {
      entities[id] = { ...entity, fields: withAttributes(withEffects(entity.fields)) };
    }
  }
  const maps: WorldState["maps"] = {};
  for (const [id, map] of Object.entries(state.maps)) {
    const withEffects = map.effects ? map : { ...map, effects: [] };
    maps[id] = { ...fillNarrative(withEffects), linkSeq: withEffects.linkSeq ?? 0 };
  }
  const filledEntities: WorldState["entities"] = {};
  for (const [id, entity] of Object.entries(entities)) {
    filledEntities[id] = fillNarrative(entity);
  }
  return { ...state, entities: filledEntities, maps };
}

function normalizePending(pending: WorldState["pending"] | unknown): CampaignPending | null {
  if (pending === null || pending === undefined) {
    return null;
  }
  const record = pending as CampaignPending;
  if (!record.queue) {
    return null;
  }
  return record;
}

export function normalizeState(state: WorldState): WorldState {
  const filled = fillBearerEffects(state);
  const withPending: WorldState = {
    ...filled,
    schemaVersion: SCHEMA_VERSION,
    pending: normalizePending(filled.pending),
    generationFlags: Array.isArray(filled.generationFlags) ? filled.generationFlags : [],
    links: Array.isArray(filled.links) ? filled.links : [],
  };
  return JSON.parse(canonicalJson(withPending)) as WorldState;
}

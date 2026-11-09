import {
  SCHEMA_VERSION,
  type CampaignPending,
  type CreatureFields,
  type EffectInstance,
  type WorldState,
} from "./types.ts";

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
    maps[id] = map.effects ? map : { ...map, effects: [] };
  }
  return { ...state, entities, maps };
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
  };
  return JSON.parse(canonicalJson(withPending)) as WorldState;
}

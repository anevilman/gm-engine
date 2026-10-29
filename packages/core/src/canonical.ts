import { instantiateCondition, isConditionSlug } from "./rules/conditions.ts";
import { SCHEMA_VERSION, type ConditionInstance, type CreatureFields, type Entity, type WorldState } from "./types.ts";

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

function migrateLegacyEntity(entity: Entity): Entity {
  if (entity.kind === "item" || entity.kind === "feature") {
    return entity;
  }
  const fields = entity.fields as CreatureFields & { conditions?: ConditionInstance[] };
  const legacy = fields.conditions;
  const { conditions: _dropped, ...rest } = fields;
  let effects = rest.effects ?? [];
  if (legacy && legacy.length > 0 && effects.length === 0) {
    const used = new Set<string>();
    effects = legacy.map((condition) => {
      const slug = isConditionSlug(condition.slug) ? condition.slug : "dead";
      let id = `eff_legacy_${slug}`;
      let n = 2;
      while (used.has(id)) {
        id = `eff_legacy_${slug}_${n}`;
        n += 1;
      }
      used.add(id);
      return instantiateCondition(id, slug, condition.value);
    });
  }
  return { ...entity, fields: { ...rest, effects } };
}

function migrateLegacyState(state: WorldState): WorldState {
  const entities: WorldState["entities"] = {};
  for (const [id, entity] of Object.entries(state.entities)) {
    entities[id] = migrateLegacyEntity(entity);
  }
  return { ...state, entities };
}

export function normalizeState(state: WorldState): WorldState {
  const migrated = migrateLegacyState(state);
  const withPending: WorldState = {
    ...migrated,
    schemaVersion: SCHEMA_VERSION,
    pending: migrated.pending ?? null,
  };
  return JSON.parse(canonicalJson(withPending)) as WorldState;
}

import { z } from "zod";
import type { Command, Entity, WorldState } from "../types.ts";
import { commandSchemaFor } from "./schemas.ts";
import type { SlashParse } from "./command-def.ts";

const ENTITY_FIELDS = new Set(["id", "entity", "actor", "target", "speaker"]);
const MAP_FIELDS = new Set(["parentMapId", "mapId", "newParent"]);
const BEARER_FIELDS = new Set(["target"]);

export function resolveEntity(state: WorldState, token: string): { ok: true; entity: Entity } | { ok: false; detail: string } {
  const byId = state.entities[token];
  if (byId) {
    return { ok: true, entity: byId };
  }
  const lower = token.toLowerCase();
  const matches = Object.values(state.entities).filter((entity) => entity.name.toLowerCase() === lower);
  if (matches.length === 1 && matches[0]) {
    return { ok: true, entity: matches[0] };
  }
  if (matches.length > 1) {
    return { ok: false, detail: `entity name "${token}" is not unique` };
  }
  return { ok: false, detail: `unknown entity ${token}` };
}

export function resolveMap(state: WorldState, token: string): { ok: true; id: string } | { ok: false; detail: string } {
  if (state.maps[token]) {
    return { ok: true, id: token };
  }
  const lower = token.toLowerCase();
  const matches = Object.values(state.maps).filter((item) => item.name.toLowerCase() === lower);
  if (matches.length === 1 && matches[0]) {
    return { ok: true, id: matches[0].id };
  }
  if (matches.length > 1) {
    return { ok: false, detail: `map name "${token}" is not unique` };
  }
  return { ok: false, detail: `unknown map ${token}` };
}

/**
 * `/addEffect` and `/removeEffect`. Id wins, then a unique case-insensitive name.
 * A hit on both an entity and a map is ambiguous.
 */
export function resolveBearer(state: WorldState, token: string): { ok: true; id: string } | { ok: false; detail: string } {
  const entity = state.entities[token];
  const map = state.maps[token];
  if (entity && map) {
    return { ok: false, detail: `name "${token}" is ambiguous` };
  }
  if (entity) {
    return { ok: true, id: entity.id };
  }
  if (map) {
    return { ok: true, id: map.id };
  }
  const lower = token.toLowerCase();
  const entities = Object.values(state.entities).filter((item) => item.name.toLowerCase() === lower);
  const maps = Object.values(state.maps).filter((item) => item.name.toLowerCase() === lower);
  if (entities.length > 0 && maps.length > 0) {
    return { ok: false, detail: `name "${token}" is ambiguous` };
  }
  if (entities.length === 1 && entities[0]) {
    return { ok: true, id: entities[0].id };
  }
  if (entities.length > 1) {
    return { ok: false, detail: `entity name "${token}" is not unique` };
  }
  if (maps.length === 1 && maps[0]) {
    return { ok: true, id: maps[0].id };
  }
  if (maps.length > 1) {
    return { ok: false, detail: `map name "${token}" is not unique` };
  }
  return { ok: false, detail: `unknown entity or map ${token}` };
}

function shapeOf(schema: z.ZodTypeAny): Record<string, z.ZodTypeAny> | null {
  const inner = unwrap(schema);
  if (inner instanceof z.ZodObject) {
    return inner.shape as Record<string, z.ZodTypeAny>;
  }
  return null;
}

function unwrap(schema: z.ZodTypeAny): z.ZodTypeAny {
  let current: z.ZodTypeAny = schema;
  for (let i = 0; i < 6; i += 1) {
    const def = current._def as { typeName?: string; innerType?: z.ZodTypeAny };
    if (
      def.typeName === "ZodOptional" ||
      def.typeName === "ZodNullable" ||
      def.typeName === "ZodDefault"
    ) {
      if (def.innerType) {
        current = def.innerType;
        continue;
      }
    }
    break;
  }
  return current;
}

function isOptional(schema: z.ZodTypeAny): boolean {
  const def = schema._def as { typeName?: string };
  return def.typeName === "ZodOptional" || def.typeName === "ZodDefault";
}

function parseTokenValue(token: string): unknown {
  if (token.startsWith("{") || token.startsWith("[")) {
    try {
      return JSON.parse(token) as unknown;
    } catch {
      return token;
    }
  }
  if (token === "true") {
    return true;
  }
  if (token === "false") {
    return false;
  }
  if (/^-?\d+(\.\d+)?$/.test(token)) {
    return Number(token);
  }
  return token;
}

function assignField(
  state: WorldState,
  kind: string,
  key: string,
  token: string,
): { ok: true; value: unknown } | { ok: false; detail: string } {
  if (kind === "addEffect" || kind === "removeEffect") {
    if (BEARER_FIELDS.has(key)) {
      const bearer = resolveBearer(state, token);
      if (!bearer.ok) {
        return bearer;
      }
      return { ok: true, value: bearer.id };
    }
  }
  if (ENTITY_FIELDS.has(key) && !(kind === "say" && token === "gm")) {
    const who = resolveEntity(state, token);
    if (!who.ok) {
      return who;
    }
    return { ok: true, value: who.entity.id };
  }
  if (MAP_FIELDS.has(key)) {
    const map = resolveMap(state, token);
    if (!map.ok) {
      return map;
    }
    return { ok: true, value: map.id };
  }
  return { ok: true, value: parseTokenValue(token) };
}

export function defaultUsage(kind: string): string {
  const schema = commandSchemaFor(kind);
  if (!schema) {
    return `/${kind}`;
  }
  const shape = shapeOf(schema);
  if (!shape) {
    return `/${kind}`;
  }
  const parts = [`/${kind}`];
  for (const [key, field] of Object.entries(shape)) {
    if (key === "kind") {
      continue;
    }
    parts.push(isOptional(field) ? `[${key}]` : `<${key}>`);
  }
  return parts.join(" ");
}

export function defaultParse(kind: string): SlashParse {
  return (tokens, state) => {
    const schema = commandSchemaFor(kind);
    if (!schema) {
      return { ok: false, detail: `no schema for ${kind}` };
    }
    const shape = shapeOf(schema);
    if (!shape) {
      return { ok: false, detail: `cannot derive parser for /${kind}` };
    }
    const keys = Object.keys(shape).filter((key) => key !== "kind");
    const values: Record<string, unknown> = { kind };
    for (const token of tokens) {
      const eq = token.indexOf("=");
      if (eq > 0 && !token.startsWith("{") && !token.startsWith("[")) {
        const key = token.slice(0, eq);
        const raw = token.slice(eq + 1);
        if (!keys.includes(key)) {
          return { ok: false, detail: `unknown field ${key}` };
        }
        const assigned = assignField(state, kind, key, raw);
        if (!assigned.ok) {
          return assigned;
        }
        values[key] = assigned.value;
      }
    }
    let positional = 0;
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token || token.includes("=") && !token.startsWith("{") && !token.startsWith("[")) {
        continue;
      }
      while (positional < keys.length) {
        const occupied = keys[positional];
        if (!occupied || !Object.prototype.hasOwnProperty.call(values, occupied)) {
          break;
        }
        positional += 1;
      }
      const key = keys[positional];
      if (!key) {
        return { ok: false, detail: "too many arguments" };
      }
      const assigned = assignField(state, kind, key, token);
      if (!assigned.ok) {
        return assigned;
      }
      values[key] = assigned.value;
      positional += 1;
    }
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      return { ok: false, detail: parsed.error.issues.map((issue) => issue.message).join("; ") };
    }
    return { ok: true, command: parsed.data as Command };
  };
}

export function failUsage(usage: string, detail?: string): { ok: false; detail: string } {
  return { ok: false, detail: detail ? `${usage} (${detail})` : usage };
}

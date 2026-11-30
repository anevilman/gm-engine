import type { Command, RngState, WorldState } from "@gm-engine/core";
import { int } from "@gm-engine/core";
import { matchesJsonSchema } from "../ports/schema.ts";
import type { ModelCall, ModelPort, ModelResult } from "../ports/types.ts";
import {
  CANDIDATE_LIMIT,
  candidateViews,
  itemView,
  placementCandidateIds,
  targetsForRule,
  trimCandidateIds,
} from "./candidates.ts";
import { placementMessages, placementSchema, relationMessages, relationSchema } from "./prompt.ts";
import { rulesForTags, type LinkRule } from "./rules.ts";

export interface LinkProgress {
  running: boolean;
  done: number;
  total: number;
  error?: string;
}

export type LinkApply = (command: Command) => { ok: true; state: WorldState } | { ok: false; detail: string };

const FALLBACK_REASON = "seeded fallback";

/**
 * Place loose maps and entities, then add relationship links.
 * Decisions are commands. This function calls the port; fold and rewind do not.
 * The campaign rng is not patched: trims and fallbacks use a copy, and the logged
 * command is the decision, so replay does not draw again.
 */
export async function runLinkingPass(args: {
  state: WorldState;
  port: ModelPort;
  apply: LinkApply;
  onProgress?: (progress: LinkProgress) => void;
}): Promise<{ state: WorldState; error?: string }> {
  let state = args.state;
  let rng = state.rng;
  let error: string | undefined;
  const placementIds = unplacedIds(state);
  const relationIds = entitiesNeedingLinks(state);
  const total = placementIds.length + relationIds.length;
  let done = 0;
  const report = () => args.onProgress?.({ running: true, done, total, ...(error ? { error } : {}) });
  report();

  for (const id of placementIds) {
    const step = await placeItem(state, rng, id, args.port, args.apply, (detail) => {
      error = detail;
    });
    state = step.state;
    rng = step.rng;
    done += 1;
    report();
  }

  for (const id of relationIds) {
    const step = await linkItem(state, rng, id, args.port, args.apply, (detail) => {
      error = detail;
    });
    state = step.state;
    rng = step.rng;
    done += 1;
    report();
  }

  args.onProgress?.({ running: false, done, total, ...(error ? { error } : {}) });
  return error ? { state, error } : { state };
}

function unplacedIds(state: WorldState): string[] {
  const maps = Object.values(state.maps)
    .filter((map) => map.unplaced === true)
    .map((map) => map.id);
  const entities = Object.values(state.entities)
    .filter((entity) => entity.kind !== "activity" && entity.unplaced === true)
    .map((entity) => entity.id);
  return [...maps, ...entities].sort();
}

function entitiesNeedingLinks(state: WorldState): string[] {
  return Object.values(state.entities)
    .filter((entity) => entity.kind !== "activity" && openRules(state, entity.id, entity.generationTags ?? []).length > 0)
    .map((entity) => entity.id)
    .sort();
}

function openRules(state: WorldState, id: string, tags: readonly string[]): LinkRule[] {
  const have = new Set((state.links ?? []).filter((link) => link.sourceId === id).map((link) => link.type));
  return rulesForTags(tags).filter((rule) => !have.has(rule.type));
}

async function placeItem(
  state: WorldState,
  rng: RngState,
  id: string,
  port: ModelPort,
  apply: LinkApply,
  note: (detail: string) => void,
): Promise<{ state: WorldState; rng: RngState }> {
  const looseTags = state.maps[id]?.looseTags ?? state.entities[id]?.looseTags;
  const all = placementCandidateIds(state, id, looseTags);
  const trimmed = trimCandidateIds(rng, all, CANDIDATE_LIMIT);
  rng = trimmed.rng;
  if (trimmed.ids.length === 0) {
    const applied = apply({ kind: "flagLink", id, flag: "noCandidate", reason: "no candidate" });
    return applied.ok ? { state: applied.state, rng } : noteFail(state, rng, applied.detail, note);
  }
  const schema = placementSchema(trimmed.ids);
  const item = itemView(state, id);
  const messages = placementMessages(state, item ?? { id, kind: "map", tags: [] }, candidateViews(state, trimmed.ids));
  const call: ModelCall = { messages, schema, schemaName: "placement", temperature: 0.3, maxTokens: 2000 };
  let choice: { parentId: string; reason: string; model?: string; attempt: number } | undefined;
  for (let attempt = 1; attempt <= 2 && !choice; attempt += 1) {
    const result = await ask(port, call);
    const parsed = result.ok ? readParent(result.json, trimmed.ids, schema) : undefined;
    if (result.ok && parsed) {
      choice = { parentId: parsed.parentId, reason: parsed.reason, model: result.model, attempt: Math.max(attempt, result.attempt) };
      break;
    }
    note(result.ok ? "parent id is not a candidate" : `${result.code}: ${result.detail}`);
  }
  let fallback = false;
  if (!choice) {
    const picked = pickId(rng, trimmed.ids);
    rng = picked.rng;
    choice = { parentId: picked.id, reason: FALLBACK_REASON, attempt: 2 };
    fallback = true;
  }
  const map = state.maps[id];
  const command: Command = map
    ? {
        kind: "moveMap",
        mapId: id,
        newParent: choice.parentId,
        reason: choice.reason,
        ...(choice.model ? { model: choice.model } : {}),
        attempt: choice.attempt,
        ...(fallback ? { fallback: true } : {}),
      }
    : {
        kind: "addLink",
        sourceId: id,
        type: "parent",
        targetId: choice.parentId,
        reason: choice.reason,
        placement: true,
        ...(choice.model ? { model: choice.model } : {}),
        attempt: choice.attempt,
        ...(fallback ? { fallback: true } : {}),
      };
  const applied = apply(command);
  if (!applied.ok) {
    return noteFail(state, rng, applied.detail, note);
  }
  return { state: applied.state, rng };
}

async function linkItem(
  state: WorldState,
  rng: RngState,
  id: string,
  port: ModelPort,
  apply: LinkApply,
  note: (detail: string) => void,
): Promise<{ state: WorldState; rng: RngState }> {
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    return { state, rng };
  }
  const rules = openRules(state, id, entity.generationTags ?? []);
  const byType = new Map<string, string[]>();
  const typesById = new Map<string, string[]>();
  for (const rule of rules) {
    const trimmed = trimCandidateIds(rng, targetsForRule(state, id, rule), CANDIDATE_LIMIT);
    rng = trimmed.rng;
    if (trimmed.ids.length === 0) {
      continue;
    }
    byType.set(rule.type, trimmed.ids);
    for (const target of trimmed.ids) {
      const list = typesById.get(target) ?? [];
      if (!list.includes(rule.type)) {
        list.push(rule.type);
      }
      typesById.set(target, list);
    }
  }
  const types = [...byType.keys()];
  const ids = [...typesById.keys()].sort();
  if (types.length === 0 || ids.length === 0) {
    return { state, rng };
  }
  const schema = relationSchema(types, ids);
  const item = itemView(state, id);
  const messages = relationMessages(state, item ?? { id, kind: "entity", tags: [] }, candidateViews(state, ids, typesById));
  const call: ModelCall = { messages, schema, schemaName: "links", temperature: 0.3, maxTokens: 2000 };
  let links: { type: string; targetId: string; reason: string }[] | undefined;
  let model: string | undefined;
  let attempt = 2;
  for (let tryN = 1; tryN <= 2 && !links; tryN += 1) {
    const result = await ask(port, call);
    const parsed = result.ok ? readLinks(result.json, byType, schema) : undefined;
    if (result.ok && parsed) {
      links = parsed;
      model = result.model;
      attempt = Math.max(tryN, result.attempt);
      break;
    }
    note(result.ok ? "link target is not a candidate" : `${result.code}: ${result.detail}`);
  }
  let fallback = false;
  if (!links) {
    const type = types[0]!;
    const pool = byType.get(type) ?? [];
    const picked = pickId(rng, pool);
    rng = picked.rng;
    links = [{ type, targetId: picked.id, reason: FALLBACK_REASON }];
    attempt = 2;
    fallback = true;
  }
  for (const link of links) {
    const applied = apply({
      kind: "addLink",
      sourceId: id,
      type: link.type,
      targetId: link.targetId,
      reason: link.reason,
      ...(model ? { model } : {}),
      attempt,
      ...(fallback ? { fallback: true } : {}),
    });
    if (!applied.ok) {
      note(applied.detail);
      break;
    }
    state = applied.state;
  }
  return { state, rng };
}

function readParent(json: unknown, ids: readonly string[], schema: Record<string, unknown>): { parentId: string; reason: string } | undefined {
  if (!matchesJsonSchema(schema, json) || !json || typeof json !== "object") {
    return undefined;
  }
  const parentId = (json as { parentId?: unknown }).parentId;
  const reason = (json as { reason?: unknown }).reason;
  if (typeof parentId !== "string" || !ids.includes(parentId) || typeof reason !== "string" || reason.length === 0 || reason.length > 200) {
    return undefined;
  }
  return { parentId, reason };
}

function readLinks(
  json: unknown,
  byType: ReadonlyMap<string, readonly string[]>,
  schema: Record<string, unknown>,
): { type: string; targetId: string; reason: string }[] | undefined {
  if (!matchesJsonSchema(schema, json) || !json || typeof json !== "object") {
    return undefined;
  }
  const raw = (json as { links?: unknown }).links;
  if (!Array.isArray(raw) || raw.length > 3) {
    return undefined;
  }
  const links: { type: string; targetId: string; reason: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      return undefined;
    }
    const type = (item as { type?: unknown }).type;
    const targetId = (item as { targetId?: unknown }).targetId;
    const reason = (item as { reason?: unknown }).reason;
    if (typeof type !== "string" || typeof targetId !== "string" || typeof reason !== "string") {
      return undefined;
    }
    const allowed = byType.get(type);
    if (!allowed || !allowed.includes(targetId) || reason.length === 0 || reason.length > 200) {
      return undefined;
    }
    links.push({ type, targetId, reason });
  }
  return links;
}

async function ask(port: ModelPort, call: ModelCall): Promise<ModelResult> {
  try {
    return await port.complete(call);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "request failed";
    return { ok: false, code: "transport", detail, attempt: 1 };
  }
}

function pickId(rng: RngState, ids: readonly string[]): { id: string; rng: RngState } {
  const rolled = int(rng, ids.length);
  return { id: ids[rolled.value - 1] ?? ids[0]!, rng: rolled.rng };
}

function noteFail(state: WorldState, rng: RngState, detail: string, note: (detail: string) => void): { state: WorldState; rng: RngState } {
  note(detail);
  return { state, rng };
}

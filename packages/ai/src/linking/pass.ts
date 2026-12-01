import type { Command, LinkFailure, RngState, WorldState } from "@gm-engine/core";
import { int } from "@gm-engine/core";
import { askModel } from "../ports/ask.ts";
import { matchesJsonSchema } from "../ports/schema.ts";
import type { ModelCall, ModelPort } from "../ports/types.ts";
import {
  CANDIDATE_LIMIT,
  candidateViews,
  itemView,
  placementCandidateIds,
  targetsForRule,
  trimCandidateIds,
} from "./candidates.ts";
import { placementMessages, placementSchema, relationMessages, relationSchema } from "./prompt.ts";
import { relationTypes, rulesForTags, type LinkRule } from "./rules.ts";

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
 *
 * Each item calls `complete()` at most twice. `complete()` retries once on empty
 * or invalid content and does not retry a timeout or a transport failure, so one
 * item sends at most four model requests. That cap stays.
 * Each failed `complete()` is stored on the decision as `{ attempt, kind }`
 * (`attempt` is the pass try, 1 or 2). `progress.error` is set while a try is
 * unresolved and cleared once a later try or the seeded fallback is applied.
 * An earlier item that is still unresolved keeps its error.
 * A relationship whose source and target are already linked is not added.
 * A model link of type `parent` is dropped. Parentage is a map id or a location.
 */
export async function runLinkingPass(args: {
  state: WorldState;
  port: ModelPort;
  apply: LinkApply;
  onProgress?: (progress: LinkProgress) => void;
}): Promise<{ state: WorldState; error?: string }> {
  let state = args.state;
  let rng = state.rng;
  let unresolved: string | undefined;
  let current: string | undefined;
  const placementIds = unplacedIds(state);
  const relationIds = entitiesNeedingLinks(state);
  const total = placementIds.length + relationIds.length;
  let done = 0;
  const emit = (running: boolean) => {
    const error = unresolved ?? current;
    args.onProgress?.({ running, done, total, ...(error ? { error } : {}) });
  };
  const note = (detail: string | undefined) => {
    current = detail;
    emit(true);
  };
  emit(true);

  for (const id of placementIds) {
    const step = await placeItem(state, rng, id, args.port, args.apply, note);
    state = step.state;
    rng = step.rng;
    if (step.unresolved) {
      unresolved = step.unresolved;
    }
    current = undefined;
    done += 1;
    emit(true);
  }

  for (const id of relationIds) {
    const step = await linkItem(state, rng, id, args.port, args.apply, note);
    state = step.state;
    rng = step.rng;
    if (step.unresolved) {
      unresolved = step.unresolved;
    }
    current = undefined;
    done += 1;
    emit(true);
  }

  emit(false);
  return unresolved ? { state, error: unresolved } : { state };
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
  note: (detail: string | undefined) => void,
): Promise<{ state: WorldState; rng: RngState; unresolved?: string }> {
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
  const call: ModelCall = { messages, schema, schemaName: "placement", temperature: 0.3 };
  const decision = await decide(port, call, (json) => readParent(json, trimmed.ids, schema), note, "parent id is not a candidate");
  let parentId: string;
  let reason: string;
  let model = decision.model;
  let attempt = decision.attempt;
  let fallback = false;
  if (decision.value) {
    parentId = decision.value.parentId;
    reason = decision.value.reason;
  } else {
    const picked = pickId(rng, trimmed.ids);
    rng = picked.rng;
    parentId = picked.id;
    reason = FALLBACK_REASON;
    model = undefined;
    attempt = 2;
    fallback = true;
  }
  const logged = loggedDecision(model, attempt, fallback, decision.failures);
  const map = state.maps[id];
  const command: Command = map
    ? { kind: "moveMap", mapId: id, newParent: parentId, reason, ...logged }
    : { kind: "addLink", sourceId: id, targetId: parentId, reason, placement: true, ...logged };
  const applied = apply(command);
  if (!applied.ok) {
    return noteFail(state, rng, applied.detail, note);
  }
  note(undefined);
  return { state: applied.state, rng };
}

async function linkItem(
  state: WorldState,
  rng: RngState,
  id: string,
  port: ModelPort,
  apply: LinkApply,
  note: (detail: string | undefined) => void,
): Promise<{ state: WorldState; rng: RngState; unresolved?: string }> {
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    return { state, rng };
  }
  const rules = openRules(state, id, entity.generationTags ?? []);
  const taken = linkedTargets(state, id);
  const byType = new Map<string, string[]>();
  const typesById = new Map<string, string[]>();
  for (const rule of rules) {
    if (rule.type === "parent") {
      continue;
    }
    const open = targetsForRule(state, id, rule).filter((target) => !taken.has(target));
    const trimmed = trimCandidateIds(rng, open, CANDIDATE_LIMIT);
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
  const types = relationTypes([...byType.keys()]);
  const ids = [...typesById.keys()].sort();
  if (types.length === 0 || ids.length === 0) {
    return { state, rng };
  }
  const schema = relationSchema(types, ids);
  const item = itemView(state, id);
  const messages = relationMessages(state, item ?? { id, kind: "entity", tags: [] }, candidateViews(state, ids, typesById));
  const call: ModelCall = { messages, schema, schemaName: "links", temperature: 0.3 };
  const decision = await decide(port, call, (json) => readLinks(json, byType, schema), note, "link target is not a candidate");
  let links = decision.value;
  let model = decision.model;
  let attempt = decision.attempt;
  let fallback = false;
  if (!links) {
    const type = types[0]!;
    const pool = byType.get(type) ?? [];
    const picked = pickId(rng, pool);
    rng = picked.rng;
    links = [{ type, targetId: picked.id, reason: FALLBACK_REASON }];
    model = undefined;
    attempt = 2;
    fallback = true;
  }
  const logged = loggedDecision(model, attempt, fallback, decision.failures);
  let wrote = false;
  for (const link of links) {
    if (link.type === "parent" || taken.has(link.targetId)) {
      continue;
    }
    const applied = apply({
      kind: "addLink",
      sourceId: id,
      type: link.type,
      targetId: link.targetId,
      reason: link.reason,
      ...logged,
    });
    if (!applied.ok) {
      note(applied.detail);
      return { state, rng, unresolved: applied.detail };
    }
    taken.add(link.targetId);
    wrote = true;
    state = applied.state;
  }
  if (wrote || decision.value) {
    note(undefined);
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

function withoutParentLinks(json: unknown): unknown {
  if (!json || typeof json !== "object") {
    return json;
  }
  const raw = (json as { links?: unknown }).links;
  if (!Array.isArray(raw)) {
    return json;
  }
  return {
    ...(json as Record<string, unknown>),
    links: raw.filter((item) => !item || typeof item !== "object" || (item as { type?: unknown }).type !== "parent"),
  };
}

function readLinks(
  json: unknown,
  byType: ReadonlyMap<string, readonly string[]>,
  schema: Record<string, unknown>,
): { type: string; targetId: string; reason: string }[] | undefined {
  const cleaned = withoutParentLinks(json);
  if (!matchesJsonSchema(schema, cleaned) || !cleaned || typeof cleaned !== "object") {
    return undefined;
  }
  const raw = (cleaned as { links?: unknown }).links;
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
    if (type === "parent") {
      continue;
    }
    const allowed = byType.get(type);
    if (!allowed || !allowed.includes(targetId) || reason.length === 0 || reason.length > 200) {
      return undefined;
    }
    links.push({ type, targetId, reason });
  }
  return links;
}

interface Choice<T> {
  value?: T;
  model?: string;
  attempt: number;
  failures: LinkFailure[];
}

/** Two `complete()` calls. Failed tries stay on `failures`. Does not clear a success. */
async function decide<T>(
  port: ModelPort,
  call: ModelCall,
  read: (json: unknown) => T | undefined,
  note: (detail: string | undefined) => void,
  badCandidate: string,
): Promise<Choice<T>> {
  const failures: LinkFailure[] = [];
  for (let tryN = 1; tryN <= 2; tryN += 1) {
    const result = await askModel(port, call);
    const parsed = result.ok ? read(result.json) : undefined;
    if (result.ok && parsed !== undefined) {
      return { value: parsed, model: result.model, attempt: Math.max(tryN, result.attempt), failures };
    }
    failures.push({ attempt: tryN, kind: result.ok ? "candidate" : result.code });
    note(result.ok ? badCandidate : `${result.code}: ${result.detail}`);
  }
  return { attempt: 2, failures };
}

function loggedDecision(
  model: string | undefined,
  attempt: number,
  fallback: boolean,
  failures: readonly LinkFailure[],
): { model?: string; attempt: number; fallback?: true; failures?: LinkFailure[] } {
  return {
    ...(model ? { model } : {}),
    attempt,
    ...(fallback ? { fallback: true as const } : {}),
    ...(failures.length > 0 ? { failures: failures.map((row) => ({ attempt: row.attempt, kind: row.kind })) } : {}),
  };
}

function linkedTargets(state: WorldState, sourceId: string): Set<string> {
  const taken = new Set<string>();
  for (const link of state.links ?? []) {
    if (link.sourceId === sourceId) {
      taken.add(link.targetId);
    }
  }
  return taken;
}

function pickId(rng: RngState, ids: readonly string[]): { id: string; rng: RngState } {
  const rolled = int(rng, ids.length);
  return { id: ids[rolled.value - 1] ?? ids[0]!, rng: rolled.rng };
}

function noteFail(
  state: WorldState,
  rng: RngState,
  detail: string,
  note: (detail: string | undefined) => void,
): { state: WorldState; rng: RngState; unresolved: string } {
  note(detail);
  return { state, rng, unresolved: detail };
}

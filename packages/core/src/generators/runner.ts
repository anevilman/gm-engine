import type { DraftWriter } from "../draft.ts";
import { nextLinkSeq } from "../map-tree.ts";
import { rollDice } from "../rules/dice.ts";
import { int } from "../rules/rng.ts";
import { emptyNotes, materializeFreeform, validateMapNode } from "../state.ts";
import {
  MAP_KINDS,
  type GenerationFlag,
  type GenerationRef,
  type MapKind,
  type FreeformEntity,
  type RejectReason,
  type RollRecord,
  type WorldState,
} from "../types.ts";
import { currentGeneratorCatalog, currentPlacedRootHook } from "./catalog.ts";
import {
  GENERATOR_DEPTH_LIMIT,
  QUOTA_REROLL_LIMIT,
  type AttachSpec,
  type CountExpr,
  type GeneratorTable,
  type RunSpec,
  type TagQuery,
} from "./types.ts";

export interface GenHost {
  kind: "map" | "entity";
  id: string;
}

export type GenHalt = { ok: false; reason: RejectReason; detail: string };

interface GenCtx {
  writer: DraftWriter;
  cmdId: string;
  dice: RollRecord[];
  seq: { n: number };
  seen: Set<string>;
}

function halt(reason: RejectReason, detail: string): GenHalt {
  return { ok: false, reason, detail };
}

function isHalt(value: unknown): value is GenHalt {
  return value !== null && typeof value === "object" && "ok" in value && (value as { ok: boolean }).ok === false && "reason" in value;
}

function tableById(id: string): GeneratorTable | GenHalt {
  const catalog = currentGeneratorCatalog();
  if (!catalog) {
    return halt("unknownRef", "no generator catalog");
  }
  const table = catalog.tables.get(id);
  if (!table) {
    return halt("unknownRef", `unknown generator ${id}`);
  }
  return table;
}

function pushRoll(ctx: GenCtx, formula: string, faces: number[], total: number, label: string): void {
  ctx.dice.push({ formula, faces, modifiers: [], total, label });
  ctx.writer.setDice(ctx.dice);
}

function rollInt(ctx: GenCtx, n: number, label: string): number {
  const rolled = int(ctx.writer.working.rng, n);
  ctx.writer.set(["rng"], rolled.rng);
  pushRoll(ctx, `1d${n}`, [rolled.value], rolled.value, label);
  return rolled.value;
}

function rollFormula(ctx: GenCtx, formula: string, label: string): { ok: true; total: number } | GenHalt {
  const rolled = rollDice(ctx.writer.working.rng, formula, { label });
  if (!("record" in rolled)) {
    return halt("schema", rolled.detail);
  }
  ctx.writer.set(["rng"], rolled.rng);
  ctx.dice.push(rolled.record);
  ctx.writer.setDice(ctx.dice);
  return { ok: true, total: rolled.record.total };
}

function rollCount(ctx: GenCtx, count: CountExpr, label: string): { ok: true; total: number } | GenHalt {
  if (count.formula !== undefined) {
    const rolled = rollFormula(ctx, count.formula, label);
    if (!rolled.ok) {
      return rolled;
    }
    return { ok: true, total: Math.max(0, rolled.total) };
  }
  return { ok: true, total: count.fixed ?? 1 };
}

function pickEntry(ctx: GenCtx, table: GeneratorTable): { ok: true; index: number } | GenHalt {
  if (table.mode === "weight") {
    const total = table.entries.reduce((sum, entry) => sum + (entry.weight ?? 0), 0);
    if (total < 1) {
      return halt("invariant", `generator ${table.id} has no weight`);
    }
    const face = rollInt(ctx, total, "table");
    let cursor = 0;
    for (let index = 0; index < table.entries.length; index += 1) {
      cursor += table.entries[index]?.weight ?? 0;
      if (face <= cursor) {
        return { ok: true, index };
      }
    }
    return halt("invariant", `weight roll missed every entry of ${table.id}`);
  }
  const faces = table.rangeFaces ?? 1;
  const face = rollInt(ctx, faces, "table");
  const index = table.entries.findIndex((entry) => {
    const range = entry.range;
    return range !== undefined && face >= range[0] && face <= range[1];
  });
  if (index < 0) {
    return halt("invariant", `roll ${face} missed every range of ${table.id}`);
  }
  return { ok: true, index };
}

function entryKey(generatorId: string, index: number): string {
  return `${generatorId}#${index}`;
}

function countExisting(state: WorldState, generatorId: string): number {
  let n = 0;
  for (const map of Object.values(state.maps)) {
    if (map.sourceGeneratorId === generatorId) {
      n += 1;
    }
  }
  for (const entity of Object.values(state.entities)) {
    if (entity.kind === "activity") {
      continue;
    }
    if (entity.sourceGeneratorId === generatorId) {
      n += 1;
    }
  }
  return n;
}

function worldHasEntry(state: WorldState, generatorId: string, index: number): boolean {
  for (const map of Object.values(state.maps)) {
    if (map.sourceGeneratorId === generatorId && map.sourceEntryIndex === index) {
      return true;
    }
  }
  for (const entity of Object.values(state.entities)) {
    if (entity.kind === "activity") {
      continue;
    }
    if (entity.sourceGeneratorId === generatorId && entity.sourceEntryIndex === index) {
      return true;
    }
  }
  return false;
}

function entryUsed(ctx: GenCtx, generatorId: string, index: number, unique: "run" | "world"): boolean {
  if (ctx.seen.has(entryKey(generatorId, index))) {
    return true;
  }
  if (unique === "world") {
    return worldHasEntry(ctx.writer.working, generatorId, index);
  }
  return false;
}

function pushFlag(ctx: GenCtx, flag: GenerationFlag): void {
  const current = ctx.writer.working.generationFlags ?? [];
  ctx.writer.set(["generationFlags"], [...current, flag]);
}

function tagsMatch(have: readonly string[] | undefined, want: readonly string[]): boolean {
  const tags = have ?? [];
  return want.every((tag) => tags.includes(tag));
}

function ancestorMaps(state: WorldState, mapId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let current: string | null = mapId;
  while (current && !seen.has(current)) {
    seen.add(current);
    out.push(current);
    const next: string | null = state.maps[current]?.parentMapId ?? null;
    current = next;
  }
  return out;
}

function mapOf(state: WorldState, host: GenHost): string | null {
  if (host.kind === "map") {
    return state.maps[host.id] ? host.id : null;
  }
  const entity = state.entities[host.id];
  if (!entity || entity.kind === "activity" || entity.location.kind !== "map") {
    return null;
  }
  return entity.location.mapId;
}

interface Match {
  kind: "map" | "entity";
  id: string;
}

function listMatches(state: WorldState, selector: TagQuery, within: TagQuery | undefined, host: GenHost): Match[] {
  const found: Match[] = [];
  if (selector.kind === "map") {
    for (const map of Object.values(state.maps)) {
      if (tagsMatch(map.generationTags, selector.tags)) {
        found.push({ kind: "map", id: map.id });
      }
    }
  } else {
    for (const entity of Object.values(state.entities)) {
      if (entity.kind === "activity") {
        continue;
      }
      if (tagsMatch(entity.generationTags, selector.tags)) {
        found.push({ kind: "entity", id: entity.id });
      }
    }
  }
  found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!within) {
    return found;
  }
  const hostMap = mapOf(state, host);
  return found.filter((item) => {
    const mapId = item.kind === "map" ? item.id : mapOf(state, item);
    if (!mapId) {
      return false;
    }
    const chain = ancestorMaps(state, mapId);
    if (hostMap && !chain.includes(hostMap)) {
      return false;
    }
    if (within.kind === "map") {
      return chain.some((id) => tagsMatch(state.maps[id]?.generationTags, within.tags));
    }
    for (const id of chain) {
      for (const entity of Object.values(state.entities)) {
        if (entity.kind === "activity" || entity.location.kind !== "map" || entity.location.mapId !== id) {
          continue;
        }
        if (tagsMatch(entity.generationTags, within.tags)) {
          return true;
        }
      }
    }
    return false;
  });
}

function appendList(ctx: GenCtx, host: GenHost, key: "pendingGenerators" | "generationRefs", value: unknown): void {
  if (host.kind === "map") {
    const map = ctx.writer.working.maps[host.id];
    const current = (key === "pendingGenerators" ? map?.pendingGenerators : map?.generationRefs) ?? [];
    ctx.writer.set(["maps", host.id, key], [...current, value]);
    return;
  }
  const entity = ctx.writer.working.entities[host.id];
  const current =
    entity && entity.kind !== "activity"
      ? ((key === "pendingGenerators" ? entity.pendingGenerators : entity.generationRefs) ?? [])
      : [];
  ctx.writer.set(["entities", host.id, key], [...current, value]);
}

interface Placement {
  parentMapId: string | null;
  entityMapId: string;
  unplaced: boolean;
}

function resolvePlacement(
  ctx: GenCtx,
  host: GenHost,
  attach: AttachSpec | undefined,
  output: "map" | "entity",
  generatorId: string,
): Placement | GenHalt {
  const state = ctx.writer.working;
  const hostMap = mapOf(state, host) ?? state.worldMapId;
  if (attach === "unparented") {
    return { parentMapId: null, entityMapId: hostMap, unplaced: false };
  }
  if (attach === "loose") {
    return { parentMapId: null, entityMapId: state.worldMapId, unplaced: true };
  }
  if (attach && typeof attach === "object") {
    const chain = ancestorMaps(state, hostMap);
    const found = chain.find((id) => tagsMatch(state.maps[id]?.generationTags, [attach.ancestor]));
    if (!found) {
      pushFlag(ctx, { code: "attach", generatorId, detail: `no ancestor tagged ${attach.ancestor}` });
      return { parentMapId: null, entityMapId: state.worldMapId, unplaced: true };
    }
    return { parentMapId: found, entityMapId: found, unplaced: false };
  }
  if (output === "map") {
    return { parentMapId: host.kind === "map" ? host.id : hostMap, entityMapId: hostMap, unplaced: false };
  }
  return { parentMapId: hostMap, entityMapId: hostMap, unplaced: false };
}

function nextLocalId(ctx: GenCtx, prefix: "map" | "ent"): string {
  const id = `${prefix}_${ctx.cmdId}_g${ctx.seq.n}`;
  ctx.seq.n += 1;
  return id;
}

function placeEntry(
  ctx: GenCtx,
  table: GeneratorTable,
  entryIndex: number,
  host: GenHost,
  attach: AttachSpec | undefined,
  looseTags: string[] | undefined,
): { ok: true; host: GenHost } | GenHalt {
  const entry = table.entries[entryIndex];
  if (!entry) {
    return halt("invariant", `generator ${table.id} has no entry ${entryIndex}`);
  }
  const where = resolvePlacement(ctx, host, attach, entry.output, table.id);
  if (isHalt(where)) {
    return where;
  }
  if (entry.output === "map") {
    const kind = (entry.kind ?? "site") as MapKind;
    if (!(MAP_KINDS as readonly string[]).includes(kind)) {
      return halt("schema", `unknown map kind ${kind}`);
    }
    const id = nextLocalId(ctx, "map");
    if (ctx.writer.working.maps[id]) {
      return halt("invariant", `map ${id} already exists`);
    }
    const node = {
      id,
      parentMapId: where.parentMapId,
      linkSeq: nextLinkSeq(ctx.writer.working),
      name: entry.name,
      prompt: entry.prompt,
      description: entry.description,
      generationTags: entry.tags,
      visibility: "gm" as const,
      kind,
      notes: emptyNotes(),
      effects: [] as [],
      sourceGeneratorId: table.id,
      sourceEntryIndex: entryIndex,
      ...(where.unplaced ? { unplaced: true } : {}),
      ...(attach === "loose" && looseTags && looseTags.length > 0 ? { looseTags: [...looseTags] } : {}),
    };
    const checked = validateMapNode(node);
    if (!checked.ok) {
      return halt("schema", checked.detail);
    }
    ctx.writer.set(["maps", id], checked.map);
    ctx.seen.add(entryKey(table.id, entryIndex));
    return { ok: true, host: { kind: "map", id } };
  }
  const kind = entry.kind ?? "npc";
  if (kind !== "npc" && kind !== "creature" && kind !== "item" && kind !== "feature") {
    return halt("schema", `unknown entity kind ${kind}`);
  }
  const id = nextLocalId(ctx, "ent");
  const built = materializeFreeform(
    {
      name: entry.name,
      kind,
      prompt: entry.prompt,
      description: entry.description,
      generationTags: entry.tags,
      visibility: "gm",
    } as FreeformEntity,
    id,
    { kind: "map", mapId: where.entityMapId },
    { kind: "gm" },
  );
  if (!built.ok) {
    return halt("schema", built.detail);
  }
  const entity = {
    ...built.entity,
    sourceGeneratorId: table.id,
    sourceEntryIndex: entryIndex,
    ...(where.unplaced ? { unplaced: true } : {}),
    ...(attach === "loose" && looseTags && looseTags.length > 0 ? { looseTags: [...looseTags] } : {}),
  };
  ctx.writer.set(["entities", id], entity);
  ctx.seen.add(entryKey(table.id, entryIndex));
  return { ok: true, host: { kind: "entity", id } };
}

type Placed = { ok: true; created: boolean };

function rollAndPlace(
  ctx: GenCtx,
  generatorId: string,
  host: GenHost,
  attach: AttachSpec | undefined,
  unique: RunSpec["unique"],
  depth: number,
  looseTags: string[] | undefined,
): Placed | GenHalt {
  if (depth >= GENERATOR_DEPTH_LIMIT) {
    return halt("depthLimit", `generator depth exceeds ${GENERATOR_DEPTH_LIMIT}`);
  }
  const table = tableById(generatorId);
  if (isHalt(table)) {
    return table;
  }
  let attempts = 0;
  let picked = pickEntry(ctx, table);
  if (!picked.ok) {
    return picked;
  }
  while (unique && entryUsed(ctx, table.id, picked.index, unique) && attempts < QUOTA_REROLL_LIMIT) {
    attempts += 1;
    picked = pickEntry(ctx, table);
    if (!picked.ok) {
      return picked;
    }
  }
  if (unique && entryUsed(ctx, table.id, picked.index, unique)) {
    pushFlag(ctx, { code: "unique", generatorId: table.id, detail: "entry repeated" });
    return { ok: true, created: false };
  }
  return placeResolved(ctx, table, picked.index, host, attach, depth, looseTags);
}

function placeResolved(
  ctx: GenCtx,
  table: GeneratorTable,
  entryIndex: number,
  host: GenHost,
  attach: AttachSpec | undefined,
  depth: number,
  looseTags?: string[],
  afterPlace?: (created: GenHost) => GenHalt | { ok: true },
): Placed | GenHalt {
  if (depth >= GENERATOR_DEPTH_LIMIT) {
    return halt("depthLimit", `generator depth exceeds ${GENERATOR_DEPTH_LIMIT}`);
  }
  const placed = placeEntry(ctx, table, entryIndex, host, attach, looseTags);
  if (!placed.ok) {
    return placed;
  }
  if (afterPlace) {
    const hooked = afterPlace(placed.host);
    if (isHalt(hooked)) {
      return hooked;
    }
  }
  for (const run of table.entries[entryIndex]?.run ?? []) {
    const step = executeRun(ctx, placed.host, run, depth + 1);
    if (isHalt(step)) {
      return step;
    }
  }
  return { ok: true, created: true };
}

function quotaTarget(run: RunSpec): string | undefined {
  return run.generator ?? run.pick;
}

function cappedCount(ctx: GenCtx, run: RunSpec, planned: number, cap: number | undefined, generatorId: string | undefined): number | GenHalt {
  if (cap === undefined || !generatorId) {
    return planned;
  }
  let times = planned;
  let attempts = 0;
  const expr = run.count ?? { fixed: planned };
  while (countExisting(ctx.writer.working, generatorId) + times > cap && attempts < QUOTA_REROLL_LIMIT) {
    attempts += 1;
    if (run.each || run.count === undefined) {
      break;
    }
    const rerolled = rollCount(ctx, expr, "count");
    if (!rerolled.ok) {
      return rerolled;
    }
    times = rerolled.total;
  }
  if (countExisting(ctx.writer.working, generatorId) + times > cap) {
    pushFlag(ctx, { code: "quota", generatorId, detail: "at-most" });
    return 0;
  }
  return times;
}

function executeRun(ctx: GenCtx, host: GenHost, run: RunSpec, depth: number): Placed | GenHalt {
  if (run.deferred === true) {
    appendList(ctx, host, "pendingGenerators", run);
    return { ok: true, created: false };
  }
  if (run.ref) {
    const matches = listMatches(ctx.writer.working, run.ref, run.within, host);
    const ref: GenerationRef = { kind: run.ref.kind, tags: [...run.ref.tags], id: matches[0]?.id ?? null };
    appendList(ctx, host, "generationRefs", ref);
    return { ok: true, created: false };
  }
  const generatorId = quotaTarget(run);
  let cap: number | undefined;
  if (run.atMost) {
    const rolled = rollCount(ctx, run.atMost, "quota");
    if (!rolled.ok) {
      return rolled;
    }
    cap = rolled.total;
  }
  let floor: number | undefined;
  if (run.atLeast) {
    const rolled = rollCount(ctx, run.atLeast, "quota");
    if (!rolled.ok) {
      return rolled;
    }
    floor = rolled.total;
  }
  const produced = produce(ctx, host, run, depth, cap, generatorId);
  if (isHalt(produced)) {
    return produced;
  }
  let extra = 0;
  while (
    floor !== undefined &&
    generatorId !== undefined &&
    countExisting(ctx.writer.working, generatorId) < floor &&
    extra < QUOTA_REROLL_LIMIT
  ) {
    if (cap !== undefined && countExisting(ctx.writer.working, generatorId) >= cap) {
      pushFlag(ctx, { code: "quota", generatorId, detail: "at-most" });
      break;
    }
    const again = one(ctx, host, run, depth);
    if (isHalt(again)) {
      return again;
    }
    extra += 1;
  }
  if (floor !== undefined && generatorId !== undefined && countExisting(ctx.writer.working, generatorId) < floor) {
    pushFlag(ctx, { code: "quota", generatorId, detail: "at-least" });
  }
  return { ok: true, created: true };
}

function produce(
  ctx: GenCtx,
  host: GenHost,
  run: RunSpec,
  depth: number,
  cap: number | undefined,
  generatorId: string | undefined,
): Placed | GenHalt {
  if (run.each && run.generator) {
    let matches = listMatches(ctx.writer.working, run.each, run.within, host);
    if (cap !== undefined && generatorId !== undefined) {
      const room = cap - countExisting(ctx.writer.working, generatorId);
      if (matches.length > Math.max(0, room)) {
        pushFlag(ctx, { code: "quota", generatorId, detail: "at-most" });
        matches = [];
      }
    }
    for (const match of matches) {
      const placed = one(ctx, match, { ...run, each: undefined, within: undefined }, depth);
      if (isHalt(placed)) {
        return placed;
      }
    }
    return { ok: true, created: true };
  }
  let times = 1;
  if (run.count) {
    const rolled = rollCount(ctx, run.count, "count");
    if (!rolled.ok) {
      return rolled;
    }
    times = rolled.total;
  }
  const capped = cappedCount(ctx, run, times, cap, generatorId);
  if (typeof capped !== "number") {
    return capped;
  }
  for (let n = 0; n < capped; n += 1) {
    const placed = one(ctx, host, run, depth);
    if (isHalt(placed)) {
      return placed;
    }
  }
  return { ok: true, created: true };
}

function one(ctx: GenCtx, host: GenHost, run: RunSpec, depth: number): Placed | GenHalt {
  if (run.chance !== undefined) {
    const face = rollInt(ctx, 100, "chance");
    if (face > run.chance) {
      return { ok: true, created: false };
    }
  }
  const id = run.pick ?? run.generator;
  if (!id) {
    return halt("schema", "run has no generator");
  }
  return rollAndPlace(ctx, id, host, run.attach, run.unique, depth, run.looseTags);
}

export interface RealizeArgs {
  cmdId: string;
  generatorId: string;
  entryIndex: number;
  host: GenHost;
  attach?: AttachSpec;
  depth: number;
}

/** Materialize one already-rolled entry and run its list. Nested tables roll here. */
export function realizeEntry(writer: DraftWriter, args: RealizeArgs): { ok: true; createdId: string; output: "map" | "entity" } | GenHalt {
  const table = tableById(args.generatorId);
  if (isHalt(table)) {
    return table;
  }
  const ctx: GenCtx = { writer, cmdId: args.cmdId, dice: [], seq: { n: 0 }, seen: new Set() };
  const hook = currentPlacedRootHook();
  const placed = placeResolved(
    ctx,
    table,
    args.entryIndex,
    args.host,
    args.attach,
    args.depth,
    undefined,
    hook
      ? (created) =>
          hook(ctx.writer, {
            id: created.id,
            output: table.entries[args.entryIndex]?.output === "entity" ? "entity" : "map",
          })
      : undefined,
  );
  if (isHalt(placed)) {
    return placed;
  }
  const created = ctx.writer.working.maps[`map_${args.cmdId}_g0`]
    ? { id: `map_${args.cmdId}_g0`, output: "map" as const }
    : { id: `ent_${args.cmdId}_g0`, output: "entity" as const };
  const entry = table.entries[args.entryIndex];
  return {
    ok: true,
    createdId: entry?.output === "entity" ? `ent_${args.cmdId}_g0` : `map_${args.cmdId}_g0`,
    output: entry?.output ?? created.output,
  };
}

export function rollTableEntry(writer: DraftWriter, generatorId: string): { ok: true; entryIndex: number } | GenHalt {
  const table = tableById(generatorId);
  if (isHalt(table)) {
    return table;
  }
  const ctx: GenCtx = { writer, cmdId: "", dice: [], seq: { n: 0 }, seen: new Set() };
  const picked = pickEntry(ctx, table);
  if (!picked.ok) {
    return picked;
  }
  return { ok: true, entryIndex: picked.index };
}

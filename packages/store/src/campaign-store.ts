import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  applyInverseHistory,
  applyPatches,
  canonicalJson,
  execute,
  fold,
  initialWorldState,
  normalizeState,
  seedRng,
  shippedTemplates,
  type CommandResult,
  type Entity,
  type Trace,
  type GameEvent,
  type GeneratorCatalog,
  type MapNode,
  type RollRecord,
  type TemplateRecord,
  type WorldState,
} from "@gm-engine/core";
import { SNAPSHOT_EVERY, configureDatabase, vacuumInto } from "./schema.ts";

const CAMPAIGN_ID = /^[A-Za-z0-9_-]+$/;

export interface StoreOptions {
  snapshotEvery?: number;
  now?: () => Date;
  /** Replace VACUUM INTO. Tests use this to simulate a failed backup. */
  backupImpl?: (db: Database, dest: string) => void;
  /** Runs inside the write transaction. Throw to prove the insert rolls back. */
  beforeCommit?: () => void;
}

export type ApplyResult = CommandResult & { resync?: boolean; backupPath?: string };

interface EventRow {
  seq: number;
  campaign_id: string;
  ts: string;
  source: string;
  actor: string;
  authority: string;
  command: string;
  patches: string;
  inverse_patches: string;
  caused_by: number | null;
  dice: string | null;
}

export class CampaignStore {
  private state: WorldState;

  private constructor(
    readonly campaignsRoot: string,
    readonly id: string,
    readonly filePath: string,
    private readonly db: Database,
    private readonly opts: Required<Pick<StoreOptions, "snapshotEvery" | "now">> & StoreOptions,
  ) {
    this.state = initialWorldState(id, "Untitled");
  }

  static create(campaignsRoot: string, id: string, name = "Untitled", opts: StoreOptions = {}): CampaignStore {
    assertId(id);
    const dir = join(campaignsRoot, id);
    mkdirSync(dir, { recursive: true });
    const filePath = join(dir, "campaign.sqlite");
    if (existsSync(filePath)) {
      throw new Error(`campaign ${id} already exists`);
    }
    const db = new Database(filePath);
    try {
      configureDatabase(db, { create: true });
      const store = new CampaignStore(campaignsRoot, id, filePath, db, withDefaults(opts));
      const state = initialWorldState(id, name);
      state.rng = seedRng(randomSeedString());
      store.writeProjection(state);
      store.seedTemplates();
      store.db.run("INSERT OR REPLACE INTO snapshots (seq, state) VALUES (0, ?)", [canonicalJson(state)]);
      store.state = state;
      return store;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  static open(campaignsRoot: string, id: string, opts: StoreOptions = {}): CampaignStore {
    assertId(id);
    const filePath = join(campaignsRoot, id, "campaign.sqlite");
    if (!existsSync(filePath)) {
      throw new Error(`campaign ${id} not found`);
    }
    const db = new Database(filePath);
    try {
      configureDatabase(db, { create: false });
      const store = new CampaignStore(campaignsRoot, id, filePath, db, withDefaults(opts));
      store.state = store.rebuild();
      return store;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  getState(): WorldState {
    return this.state;
  }

  eventsAfter(after = 0): GameEvent[] {
    return this.loadEvents(after);
  }

  apply(input: unknown, exec?: { trace?: Trace; generators?: GeneratorCatalog }): ApplyResult {
    const result = execute(this.state, input, {
      templates: this.loadTemplates(),
      ...(exec?.trace ? { trace: exec.trace } : {}),
      ...(exec?.generators ? { generators: exec.generators } : {}),
    });
    if (!result.ok) {
      if (result.denial) {
        return this.persistDenial(result, result.denial);
      }
      return result;
    }
    if (result.directive) {
      if (result.directive.type === "undo") {
        const target = this.undoTarget();
        if (!target.ok) {
          return target;
        }
        return this.rewindTo(target.toSeq);
      }
      return this.rewindTo(result.directive.toSeq);
    }
    if (result.events.length === 0) {
      return result;
    }
    const stamped = result.events.map((event) => ({ ...event, ts: this.opts.now().toISOString() }));
    const folded = fold(this.state, stamped);
    if (canonicalJson(folded) !== canonicalJson(result.state)) {
      throw new Error("fold(events) diverged from execute state");
    }
    const frames = framesAfter(this.state, stamped);
    const tx = this.db.transaction(() => {
      this.insertEvents(stamped);
      this.writeProjection(folded);
      this.writeSnapshots(frames);
      this.opts.beforeCommit?.();
    });
    tx();
    this.state = folded;
    return { ...result, events: stamped, state: folded };
  }

  private persistDenial(result: Extract<ApplyResult, { ok: false }>, denial: GameEvent): ApplyResult {
    const stamped = { ...denial, ts: this.opts.now().toISOString() };
    const folded = fold(this.state, [stamped]);
    const frames = framesAfter(this.state, [stamped]);
    const tx = this.db.transaction(() => {
      this.insertEvents([stamped]);
      this.writeProjection(folded);
      this.writeSnapshots(frames);
      this.opts.beforeCommit?.();
    });
    tx();
    this.state = folded;
    return { ...result, denial: stamped };
  }

  /** Latest snapshot at or before `toSeq`, then fold. Defaults to the live log. */
  rebuild(toSeq?: number): WorldState {
    const target = toSeq ?? this.maxSeq();
    const snap = this.db
      .query("SELECT seq, state FROM snapshots WHERE seq <= ? ORDER BY seq DESC LIMIT 1")
      .get(target) as { seq: number; state: string } | null;
    const campaign = this.campaignRow();
    const base = snap
      ? (JSON.parse(snap.state) as WorldState)
      : initialWorldState(campaign.id, campaign.name);
    const fromSeq = snap?.seq ?? 0;
    const events = this.loadEvents(fromSeq, target);
    return fold(base, events);
  }

  /** Projection tables, not the log. */
  readLive(): WorldState {
    const campaign = this.campaignRow();
    const maps: Record<string, MapNode> = {};
    const mapRows = this.db
      .query(
        "SELECT id, parent_map_id, name, kind, grid, background, notes, effects, prompt, description, generation_tags, visibility, link_seq, generation FROM maps",
      )
      .all() as {
      id: string;
      parent_map_id: string | null;
      name: string;
      kind: MapNode["kind"];
      grid: string | null;
      background: string | null;
      notes: string;
      effects: string | null;
      prompt: string;
      description: string;
      generation_tags: string;
      visibility: string;
      link_seq: number;
      generation: string | null;
    }[];
    for (const row of mapRows) {
      const node: MapNode = {
        id: row.id,
        parentMapId: row.parent_map_id,
        linkSeq: row.link_seq,
        name: row.name,
        prompt: row.prompt,
        description: row.description,
        generationTags: JSON.parse(row.generation_tags) as string[],
        visibility: row.visibility === "gm" ? "gm" : "all",
        kind: row.kind,
        notes: JSON.parse(row.notes) as MapNode["notes"],
        effects: row.effects ? (JSON.parse(row.effects) as MapNode["effects"]) : [],
      };
      if (row.grid !== null) {
        node.grid = JSON.parse(row.grid) as MapNode["grid"];
      }
      if (row.background !== null) {
        node.background = JSON.parse(row.background) as MapNode["background"];
      }
      if (row.generation !== null) {
        const extra = JSON.parse(row.generation) as Partial<MapNode>;
        if (extra.sourceGeneratorId !== undefined) {
          node.sourceGeneratorId = extra.sourceGeneratorId;
        }
        if (extra.sourceEntryIndex !== undefined) {
          node.sourceEntryIndex = extra.sourceEntryIndex;
        }
        if (extra.pendingGenerators !== undefined) {
          node.pendingGenerators = extra.pendingGenerators;
        }
        if (extra.generationRefs !== undefined) {
          node.generationRefs = extra.generationRefs;
        }
        if (extra.unplaced === true) {
          node.unplaced = true;
        }
        if (extra.looseTags !== undefined) {
          node.looseTags = extra.looseTags;
        }
        if (extra.nameFromGm === true) {
          node.nameFromGm = true;
        }
        if (extra.descriptionFromGm === true) {
          node.descriptionFromGm = true;
        }
        if (extra.linkReview !== undefined) {
          node.linkReview = extra.linkReview;
        }
        if (extra.detailReview !== undefined) {
          node.detailReview = extra.detailReview;
        }
        if (extra.features !== undefined) {
          node.features = extra.features;
        }
      }
      maps[row.id] = node;
    }
    const entities: Record<string, Entity> = {};
    const entityRows = this.db.query("SELECT id, state FROM entities").all() as { id: string; state: string }[];
    for (const row of entityRows) {
      entities[row.id] = JSON.parse(row.state) as Entity;
    }
    const encounterRow = this.db
      .query('SELECT map_id, round, "order" AS ord, turn_index FROM encounters WHERE active = 1 LIMIT 1')
      .get() as
      | { map_id: string; round: number; ord: string; turn_index: number }
      | null;
    const state: WorldState = {
      version: this.maxSeq(),
      campaignId: campaign.id,
      name: campaign.name,
      schemaVersion: campaign.schema_version,
      worldMapId: campaign.world_map_id,
      rng: JSON.parse(campaign.rng_state) as WorldState["rng"],
      maps,
      entities,
      encounter: encounterRow
        ? {
            mapId: encounterRow.map_id,
            round: encounterRow.round,
            order: JSON.parse(encounterRow.ord) as string[],
            turnIndex: encounterRow.turn_index,
          }
        : null,
      pending: parsePending(campaign.pending),
      generationFlags: JSON.parse(campaign.generation_flags) as WorldState["generationFlags"],
      links: JSON.parse(campaign.links) as WorldState["links"],
    };
    return normalizeState(state);
  }

  branch(newId: string): { id: string; path: string } {
    assertId(newId);
    const dir = join(this.campaignsRoot, newId);
    mkdirSync(dir, { recursive: true });
    const dest = join(dir, "campaign.sqlite");
    if (existsSync(dest)) {
      throw new Error(`campaign ${newId} already exists`);
    }
    this.db.exec("PRAGMA wal_checkpoint(FULL)");
    copyFileSync(this.filePath, dest);
    const copy = new Database(dest);
    try {
      copy.exec("PRAGMA foreign_keys = ON");
      const tx = copy.transaction(() => {
        copy.run("UPDATE campaign SET id = ?", [newId]);
        copy.run("UPDATE events SET campaign_id = ?", [newId]);
        const snaps = copy.query("SELECT seq, state FROM snapshots").all() as { seq: number; state: string }[];
        for (const snap of snaps) {
          const parsed = JSON.parse(snap.state) as WorldState;
          parsed.campaignId = newId;
          copy.run("UPDATE snapshots SET state = ? WHERE seq = ?", [canonicalJson(parsed), snap.seq]);
        }
      });
      tx();
    } finally {
      copy.close();
    }
    return { id: newId, path: dest };
  }

  close(): void {
    this.db.close();
  }

  /** Exposed for schema tests that inspect pragmas and tables. */
  database(): Database {
    return this.db;
  }

  private undoTarget(): { ok: true; toSeq: number } | { ok: false; reason: "invariant"; detail: string } {
    const events = this.loadEvents(0);
    if (events.length === 0) {
      return { ok: false, reason: "invariant", detail: "nothing to undo" };
    }
    const bySeq = new Map(events.map((event) => [event.seq, event]));
    let cursor = events[events.length - 1]!;
    while (cursor.causedBy !== undefined) {
      const parent = bySeq.get(cursor.causedBy);
      if (!parent) {
        break;
      }
      cursor = parent;
    }
    if (this.state.pending?.paused) {
      const pausedId = this.state.pending.paused.activityId;
      const activity = this.state.entities[pausedId];
      if (activity && activity.kind === "activity") {
        const rootSeq = activity.fields.rootSeq;
        if (rootSeq <= cursor.seq) {
          return { ok: true, toSeq: rootSeq - 1 };
        }
      }
    }
    return { ok: true, toSeq: cursor.seq - 1 };
  }

  private rewindTo(toSeq: number): ApplyResult {
    if (!Number.isInteger(toSeq) || toSeq < 0) {
      return { ok: false, reason: "schema", detail: "toSeq must be a non-negative integer" };
    }
    if (toSeq > this.state.version) {
      return { ok: false, reason: "invariant", detail: `toSeq ${toSeq} is past version ${this.state.version}` };
    }
    if (toSeq === this.state.version) {
      return { ok: false, reason: "invariant", detail: "already at that seq" };
    }
    const backup = this.writeBackup(toSeq);
    if (!backup.ok) {
      return { ok: false, reason: "backupFailed", detail: backup.detail };
    }
    const removed = this.loadEvents(toSeq);
    const fast = normalizeState(applyInverseHistory(this.state, removed, toSeq));
    const tx = this.db.transaction(() => {
      this.db.run("DELETE FROM events WHERE seq > ?", [toSeq]);
      this.db.run("DELETE FROM snapshots WHERE seq > ?", [toSeq]);
      this.writeProjection(fast);
      this.opts.beforeCommit?.();
    });
    tx();
    this.state = fast;
    return { ok: true, events: [], state: fast, warnings: [], resync: true, backupPath: backup.path };
  }

  private writeBackup(toSeq: number): { ok: true; path: string } | { ok: false; detail: string } {
    const dir = join(this.campaignsRoot, this.id, "backups");
    mkdirSync(dir, { recursive: true });
    const ts = this.opts.now().toISOString().replaceAll(":", "-").replaceAll(".", "-");
    let dest = join(dir, `${ts}-pre-rewind-${toSeq}.sqlite`);
    if (existsSync(dest)) {
      dest = join(dir, `${ts}-pre-rewind-${toSeq}-${crypto.randomUUID()}.sqlite`);
    }
    try {
      const impl = this.opts.backupImpl ?? vacuumInto;
      impl(this.db, dest);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, detail };
    }
    return { ok: true, path: dest };
  }

  private insertEvents(events: readonly GameEvent[]): void {
    const insertEvent = this.db.query(
      `INSERT INTO events
        (seq, campaign_id, ts, source, actor, authority, command, patches, inverse_patches, caused_by, dice)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertPerceiver = this.db.query(
      "INSERT INTO event_perceivers (event_seq, entity_id) VALUES (?, ?)",
    );
    for (const event of events) {
      insertEvent.run(
        event.seq,
        event.campaignId,
        event.ts,
        event.source,
        JSON.stringify(event.actor),
        event.authority,
        JSON.stringify(event.command),
        JSON.stringify(event.patches),
        JSON.stringify(event.inversePatches),
        event.causedBy ?? null,
        event.dice === null ? null : JSON.stringify(event.dice),
      );
      for (const perceiver of event.perceivers) {
        insertPerceiver.run(event.seq, perceiver);
      }
    }
  }

  private writeSnapshots(frames: readonly WorldState[]): void {
    const insert = this.db.query("INSERT OR REPLACE INTO snapshots (seq, state) VALUES (?, ?)");
    for (const frame of frames) {
      if (frame.version > 0 && frame.version % this.opts.snapshotEvery === 0) {
        insert.run(frame.version, canonicalJson(frame));
      }
    }
  }

  private seedTemplates(): void {
    const insert = this.db.query(
      "INSERT INTO templates (id, kind, version, source, license, data) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const row of shippedTemplates()) {
      insert.run(row.id, row.kind, row.version, JSON.stringify(row.source), row.source.license, JSON.stringify(row.data));
    }
  }

  private loadTemplates(): TemplateRecord[] {
    const rows = this.db
      .query("SELECT id, kind, version, source, data FROM templates")
      .all() as { id: string; kind: string; version: number; source: string; data: string }[];
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      version: row.version,
      source: JSON.parse(row.source) as TemplateRecord["source"],
      data: JSON.parse(row.data) as Record<string, unknown>,
    }));
  }

  private writeProjection(state: WorldState): void {
    this.db.run("DELETE FROM entities");
    this.db.run("DELETE FROM maps");
    this.db.run("DELETE FROM encounters");
    this.db.run(
      `INSERT INTO campaign (id, name, schema_version, rng_state, pending, world_map_id, generation_flags, links) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         schema_version = excluded.schema_version,
         rng_state = excluded.rng_state,
         pending = excluded.pending,
         world_map_id = excluded.world_map_id,
         generation_flags = excluded.generation_flags,
         links = excluded.links`,
      [
        state.campaignId,
        state.name,
        state.schemaVersion,
        JSON.stringify(state.rng),
        state.pending === null ? null : JSON.stringify(state.pending),
        state.worldMapId,
        JSON.stringify(state.generationFlags ?? []),
        JSON.stringify(state.links ?? []),
      ],
    );
    const insertMap = this.db.query(
      `INSERT INTO maps (
         id, parent_map_id, name, kind, grid, background, notes, effects, prompt, description, generation_tags, visibility, link_seq, generation
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const map of Object.values(state.maps)) {
      insertMap.run(
        map.id,
        map.parentMapId,
        map.name,
        map.kind,
        map.grid ? JSON.stringify(map.grid) : null,
        map.background ? JSON.stringify(map.background) : null,
        JSON.stringify(map.notes),
        JSON.stringify(map.effects ?? []),
        map.prompt ?? "",
        map.description ?? "",
        JSON.stringify(map.generationTags ?? []),
        map.visibility ?? "all",
        map.linkSeq ?? 0,
        mapGeneration(map),
      );
    }
    const insertEntity = this.db.query(
      `INSERT INTO entities (id, kind, template_id, template_version, map_id, x, y, carried_by, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const entity of Object.values(state.entities)) {
      let mapId: string | null = null;
      let x: number | null = null;
      let y: number | null = null;
      let carriedBy: string | null = null;
      if (entity.location.kind === "map") {
        mapId = entity.location.mapId;
        x = entity.location.at?.x ?? null;
        y = entity.location.at?.y ?? null;
      } else {
        carriedBy = entity.location.by;
      }
      insertEntity.run(
        entity.id,
        entity.kind,
        entity.templateId ?? null,
        entity.templateVersion ?? null,
        mapId,
        x,
        y,
        carriedBy,
        JSON.stringify(entity),
      );
    }
    if (state.encounter) {
      this.db.run(
        `INSERT INTO encounters (id, map_id, round, "order", turn_index, active)
         VALUES ('current', ?, ?, ?, ?, 1)`,
        [
          state.encounter.mapId,
          state.encounter.round,
          JSON.stringify(state.encounter.order),
          state.encounter.turnIndex,
        ],
      );
    }
  }

  private loadEvents(after: number, through?: number): GameEvent[] {
    const rows =
      through === undefined
        ? (this.db.query("SELECT * FROM events WHERE seq > ? ORDER BY seq ASC").all(after) as EventRow[])
        : (this.db
            .query("SELECT * FROM events WHERE seq > ? AND seq <= ? ORDER BY seq ASC")
            .all(after, through) as EventRow[]);
    if (rows.length === 0) {
      return [];
    }
    const perceiverRows = this.db
      .query("SELECT event_seq, entity_id FROM event_perceivers ORDER BY event_seq, entity_id")
      .all() as { event_seq: number; entity_id: string }[];
    const bySeq = new Map<number, string[]>();
    for (const row of perceiverRows) {
      const list = bySeq.get(row.event_seq);
      if (list) {
        list.push(row.entity_id);
      } else {
        bySeq.set(row.event_seq, [row.entity_id]);
      }
    }
    return rows.map((row) => {
      const event: GameEvent = {
        seq: row.seq,
        campaignId: row.campaign_id,
        ts: row.ts,
        source: row.source as GameEvent["source"],
        actor: JSON.parse(row.actor) as GameEvent["actor"],
        authority: row.authority as GameEvent["authority"],
        command: JSON.parse(row.command) as GameEvent["command"],
        patches: JSON.parse(row.patches) as GameEvent["patches"],
        inversePatches: JSON.parse(row.inverse_patches) as GameEvent["inversePatches"],
        dice: parseDice(row.dice),
        perceivers: bySeq.get(row.seq) ?? [],
      };
      if (row.caused_by !== null) {
        event.causedBy = row.caused_by;
      }
      return event;
    });
  }

  private maxSeq(): number {
    const row = this.db.query("SELECT COALESCE(MAX(seq), 0) AS n FROM events").get() as { n: number };
    return row.n;
  }

  private campaignRow(): {
    id: string;
    name: string;
    schema_version: number;
    rng_state: string;
    pending: string | null;
    world_map_id: string;
    generation_flags: string;
    links: string;
  } {
    const row = this.db
      .query("SELECT id, name, schema_version, rng_state, pending, world_map_id, generation_flags, links FROM campaign")
      .get() as
      | {
          id: string;
          name: string;
          schema_version: number;
          rng_state: string;
          pending: string | null;
          world_map_id: string;
          generation_flags: string;
          links: string;
        }
      | null;
    if (!row) {
      throw new Error("campaign row missing");
    }
    return row;
  }
}

function mapGeneration(map: MapNode): string | null {
  const blob: Record<string, unknown> = {};
  if (map.sourceGeneratorId !== undefined) {
    blob["sourceGeneratorId"] = map.sourceGeneratorId;
  }
  if (map.sourceEntryIndex !== undefined) {
    blob["sourceEntryIndex"] = map.sourceEntryIndex;
  }
  if (map.pendingGenerators !== undefined) {
    blob["pendingGenerators"] = map.pendingGenerators;
  }
  if (map.generationRefs !== undefined) {
    blob["generationRefs"] = map.generationRefs;
  }
  if (map.unplaced === true) {
    blob["unplaced"] = true;
  }
  if (map.looseTags !== undefined) {
    blob["looseTags"] = map.looseTags;
  }
  if (map.nameFromGm === true) {
    blob["nameFromGm"] = true;
  }
  if (map.descriptionFromGm === true) {
    blob["descriptionFromGm"] = true;
  }
  if (map.linkReview !== undefined) {
    blob["linkReview"] = map.linkReview;
  }
  if (map.detailReview !== undefined) {
    blob["detailReview"] = map.detailReview;
  }
  if (map.features !== undefined && map.features.length > 0) {
    blob["features"] = map.features;
  }
  return Object.keys(blob).length === 0 ? null : JSON.stringify(blob);
}

function withDefaults(opts: StoreOptions): Required<Pick<StoreOptions, "snapshotEvery" | "now">> & StoreOptions {
  return {
    ...opts,
    snapshotEvery: opts.snapshotEvery ?? SNAPSHOT_EVERY,
    now: opts.now ?? (() => new Date()),
  };
}

function framesAfter(start: WorldState, events: readonly GameEvent[]): WorldState[] {
  const frames: WorldState[] = [];
  let cursor = start;
  for (const event of events) {
    cursor = normalizeState({ ...applyPatches(cursor, event.patches), version: event.seq });
    frames.push(cursor);
  }
  return frames;
}

function assertId(id: string): void {
  if (!CAMPAIGN_ID.test(id)) {
    throw new Error(`invalid campaign id ${id}`);
  }
}

function parsePending(raw: string | null | undefined): WorldState["pending"] {
  if (raw === null || raw === undefined || raw === "") {
    return null;
  }
  try {
    return JSON.parse(raw) as WorldState["pending"];
  } catch {
    return null;
  }
}

function parseDice(raw: string | null): RollRecord[] | null {
  if (raw === null || raw === "") {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RollRecord[]) : null;
  } catch {
    return null;
  }
}

function randomSeedString(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createCampaignFile(
  campaignsRoot: string,
  id: string,
  name = "Untitled",
): { id: string; path: string } {
  const store = CampaignStore.create(campaignsRoot, id, name);
  const path = store.filePath;
  store.close();
  return { id, path };
}

export function listCampaignFiles(campaignsRoot: string): { id: string; name: string; path: string }[] {
  if (!existsSync(campaignsRoot)) {
    return [];
  }
  const out: { id: string; name: string; path: string }[] = [];
  for (const entry of readdirSync(campaignsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !CAMPAIGN_ID.test(entry.name)) {
      continue;
    }
    const path = join(campaignsRoot, entry.name, "campaign.sqlite");
    if (!existsSync(path)) {
      continue;
    }
    const db = new Database(path, { readonly: true });
    try {
      const row = db.query("SELECT name FROM campaign").get() as { name: string } | null;
      out.push({ id: entry.name, name: row?.name ?? entry.name, path });
    } finally {
      db.close();
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

const M1_SCHEMA = `
CREATE TABLE IF NOT EXISTS campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL CHECK (license = 'ORC'),
  data TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  source TEXT NOT NULL,
  actor TEXT NOT NULL,
  authority TEXT NOT NULL,
  command TEXT NOT NULL,
  patches TEXT NOT NULL,
  inverse_patches TEXT NOT NULL,
  caused_by INTEGER,
  dice TEXT
);
CREATE TABLE IF NOT EXISTS event_perceivers (
  event_seq INTEGER NOT NULL,
  entity_id TEXT NOT NULL,
  PRIMARY KEY (event_seq, entity_id),
  FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS event_perceivers_entity_id ON event_perceivers (entity_id);
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  template_id TEXT,
  template_version INTEGER,
  map_id TEXT,
  x INTEGER,
  y INTEGER,
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  grid TEXT,
  notes TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  "order" TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  turn TEXT NOT NULL,
  active INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  seq INTEGER PRIMARY KEY NOT NULL,
  state TEXT NOT NULL
);
`;

describe("schema v2 carried_by migration", () => {
  test("opens an M1 file, backfills carried_by, keeps events, rebuild == live", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-mig-"));
    try {
      const campDir = join(dir, "old");
      mkdirSync(campDir, { recursive: true });
      const path = join(campDir, "campaign.sqlite");
      const db = new Database(path);
      db.exec("PRAGMA foreign_keys = ON");
      db.exec(M1_SCHEMA);
      db.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state) VALUES (?, ?, ?, ?)",
        ["old", "Old", 1, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" })],
      );
      db.run(
        "INSERT INTO maps (id, parent_id, name, kind, grid, notes) VALUES (?, ?, ?, ?, ?, ?)",
        ["world", null, "World", "region", null, JSON.stringify({ public: "", gm: "" })],
      );
      const carrier = {
        id: "ent_ada",
        name: "Ada",
        kind: "pc",
        location: { kind: "map", mapId: "world" },
        notes: { public: "", gm: "" },
        controller: { kind: "player", playerId: "local" },
        pins: [],
        fields: {
          level: 1,
          size: "med",
          traits: [],
          ac: 16,
          hp: { current: 10, temp: 0, max: 10 },
          perception: 2,
          saves: { fortitude: 2, reflex: 2, will: 2 },
          speed: 25,
          skills: {},
          immunities: [],
          resistances: [],
          weaknesses: [],
          strikes: [],
          effects: [],
        },
      };
      const item = {
        id: "ent_sword",
        name: "Sword",
        kind: "item",
        location: { kind: "carried", by: "ent_ada" },
        notes: { public: "", gm: "" },
        controller: { kind: "gm" },
        pins: [],
        fields: { quantity: 1 },
      };
      db.run(
        "INSERT INTO entities (id, kind, template_id, template_version, map_id, x, y, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ["ent_ada", "pc", null, null, "world", null, null, JSON.stringify(carrier)],
      );
      db.run(
        "INSERT INTO entities (id, kind, template_id, template_version, map_id, x, y, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ["ent_sword", "item", null, null, null, null, null, JSON.stringify(item)],
      );
      db.run(
        `INSERT INTO events (seq, campaign_id, ts, source, actor, authority, command, patches, inverse_patches, caused_by, dice)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          1,
          "old",
          "2026-01-01T00:00:00.000Z",
          "player",
          JSON.stringify({ kind: "player", playerId: "local" }),
          "player",
          JSON.stringify({ cmdId: "spawn", type: "spawnEntity", payload: {}, visibility: "all" }),
          JSON.stringify([{ op: "set", path: ["entities", "ent_ada"], value: carrier }]),
          JSON.stringify([{ op: "delete", path: ["entities", "ent_ada"] }]),
          null,
          null,
        ],
      );
      db.run(
        `INSERT INTO events (seq, campaign_id, ts, source, actor, authority, command, patches, inverse_patches, caused_by, dice)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          2,
          "old",
          "2026-01-01T00:00:01.000Z",
          "player",
          JSON.stringify({ kind: "player", playerId: "local" }),
          "player",
          JSON.stringify({ cmdId: "item", type: "spawnEntity", payload: {}, visibility: "all" }),
          JSON.stringify([{ op: "set", path: ["entities", "ent_sword"], value: item }]),
          JSON.stringify([{ op: "delete", path: ["entities", "ent_sword"] }]),
          null,
          null,
        ],
      );
      db.close();

      const store = CampaignStore.open(dir, "old");
      const opened = store.database();
      const cols = (opened.query("PRAGMA table_info(entities)").all() as { name: string }[]).map((row) => row.name);
      expect(cols).toContain("carried_by");
      const indexes = opened.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'entities_carried_by'").all();
      expect(indexes.length).toBe(1);
      const version = opened.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      expect(version.schema_version).toBe(5);
      const campCols = (opened.query("PRAGMA table_info(campaign)").all() as { name: string }[]).map((row) => row.name);
      expect(campCols).toContain("pending");
      const carried = opened.query("SELECT id, carried_by FROM entities ORDER BY id").all() as { id: string; carried_by: string | null }[];
      expect(carried).toEqual([
        { id: "ent_ada", carried_by: null },
        { id: "ent_sword", carried_by: "ent_ada" },
      ]);
      expect(store.eventsAfter(0)).toHaveLength(2);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const V4_SCHEMA = `
CREATE TABLE campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT
);
CREATE TABLE templates (
  id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL,
  license TEXT NOT NULL CHECK (license = 'ORC'), data TEXT NOT NULL, PRIMARY KEY (id, version)
);
CREATE TABLE events (
  seq INTEGER PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL, ts TEXT NOT NULL, source TEXT NOT NULL,
  actor TEXT NOT NULL, authority TEXT NOT NULL, command TEXT NOT NULL, patches TEXT NOT NULL,
  inverse_patches TEXT NOT NULL, caused_by INTEGER, dice TEXT
);
CREATE TABLE event_perceivers (
  event_seq INTEGER NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (event_seq, entity_id),
  FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE
);
CREATE TABLE entities (
  id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, template_id TEXT, template_version INTEGER,
  map_id TEXT, x INTEGER, y INTEGER, carried_by TEXT, state TEXT NOT NULL
);
CREATE TABLE maps (
  id TEXT PRIMARY KEY NOT NULL, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL,
  grid TEXT, notes TEXT NOT NULL, effects TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE encounters (
  id TEXT PRIMARY KEY NOT NULL, map_id TEXT NOT NULL, round INTEGER NOT NULL, "order" TEXT NOT NULL,
  turn_index INTEGER NOT NULL, turn TEXT NOT NULL, active INTEGER NOT NULL
);
CREATE TABLE snapshots (seq INTEGER PRIMARY KEY NOT NULL, state TEXT NOT NULL);
`;

describe("schema v4 to v5 legacy pending migration", () => {
  test("keeps rows, cancels legacy pending with a note, rebuild == live", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-mig5-"));
    try {
      const campDir = join(dir, "old");
      mkdirSync(campDir, { recursive: true });
      const path = join(campDir, "campaign.sqlite");
      const db = new Database(path);
      db.exec("PRAGMA foreign_keys = ON");
      db.exec(V4_SCHEMA);
      const legacy = {
        rootSeq: 1,
        actor: "ent_a",
        queue: [{ id: "x", kind: "heal", params: { target: "ent_a", amount: 1 }, depth: 0 }],
        stepsRun: 1,
      };
      db.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state, pending) VALUES (?, ?, ?, ?, ?)",
        ["old", "Old", 4, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" }), JSON.stringify(legacy)],
      );
      db.run(
        "INSERT INTO maps (id, parent_id, name, kind, grid, notes, effects) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ["world", null, "World", "region", null, JSON.stringify({ public: "", gm: "" }), "[]"],
      );
      db.run(
        "INSERT INTO snapshots (seq, state) VALUES (0, ?)",
        [
          JSON.stringify({
            version: 0,
            campaignId: "old",
            name: "Old",
            schemaVersion: 4,
            rng: { algo: "pcg32", state: "0", inc: "1" },
            maps: { world: { id: "world", parentId: null, name: "World", kind: "region", notes: { public: "", gm: "" }, effects: [] } },
            entities: {},
            encounter: null,
            pending: legacy,
          }),
        ],
      );
      db.close();
      const store = CampaignStore.open(dir, "old");
      const opened = store.database();
      const version = opened.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      expect(version.schema_version).toBe(5);
      expect(store.getState().pending).toBeNull();
      const events = store.eventsAfter(0);
      expect(events.some((event) => JSON.stringify(event.command.payload).includes("legacy pending action cancelled by M3.2 migration"))).toBe(true);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


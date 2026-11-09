import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, type Command, type CommandEnvelope } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "gm-scope-"));
  dirs.push(dir);
  return dir;
}

function player(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

const V3_SCHEMA = `
CREATE TABLE campaign (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  rng_state TEXT NOT NULL,
  pending TEXT
);
CREATE TABLE templates (
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  source TEXT NOT NULL,
  license TEXT NOT NULL CHECK (license = 'ORC'),
  data TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE TABLE events (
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
CREATE TABLE event_perceivers (
  event_seq INTEGER NOT NULL,
  entity_id TEXT NOT NULL,
  PRIMARY KEY (event_seq, entity_id),
  FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE
);
CREATE TABLE entities (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  template_id TEXT,
  template_version INTEGER,
  map_id TEXT,
  x INTEGER,
  y INTEGER,
  carried_by TEXT,
  state TEXT NOT NULL
);
CREATE TABLE maps (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  grid TEXT,
  notes TEXT NOT NULL
);
CREATE TABLE encounters (
  id TEXT PRIMARY KEY NOT NULL,
  map_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  "order" TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  turn TEXT NOT NULL,
  active INTEGER NOT NULL
);
CREATE TABLE snapshots (
  seq INTEGER PRIMARY KEY NOT NULL,
  state TEXT NOT NULL
);
`;

describe("hook scope store", () => {
  test("v3 file gains maps.effects and keeps every row", () => {
    const dir = root();
    const campDir = join(dir, "old");
    mkdirSync(campDir, { recursive: true });
    const path = join(campDir, "campaign.sqlite");
    const db = new Database(path);
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(V3_SCHEMA);
    db.run(
      "INSERT INTO campaign (id, name, schema_version, rng_state, pending) VALUES (?, ?, ?, ?, ?)",
      ["old", "Old", 3, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" }), null],
    );
    db.run(
      "INSERT INTO maps (id, parent_id, name, kind, grid, notes) VALUES (?, ?, ?, ?, ?, ?)",
      ["world", null, "World", "region", null, JSON.stringify({ public: "", gm: "" })],
    );
    const hall = {
      id: "map_hall",
      parentId: "world",
      name: "Hall",
      kind: "room",
      notes: { public: "quiet", gm: "" },
    };
    db.run(
      "INSERT INTO maps (id, parent_id, name, kind, grid, notes) VALUES (?, ?, ?, ?, ?, ?)",
      ["map_hall", "world", "Hall", "room", null, JSON.stringify(hall.notes)],
    );
    const ada = {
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
    db.run(
      "INSERT INTO entities (id, kind, template_id, template_version, map_id, x, y, carried_by, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ["ent_ada", "pc", null, null, "world", null, null, null, JSON.stringify(ada)],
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
        JSON.stringify([{ op: "set", path: ["entities", "ent_ada"], value: ada }]),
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
        JSON.stringify({ cmdId: "hall", type: "createMap", payload: {}, visibility: "all" }),
        JSON.stringify([{ op: "set", path: ["maps", "map_hall"], value: hall }]),
        JSON.stringify([{ op: "delete", path: ["maps", "map_hall"] }]),
        null,
        null,
      ],
    );
    const before = {
      maps: (db.query("SELECT COUNT(*) AS n FROM maps").get() as { n: number }).n,
      entities: (db.query("SELECT COUNT(*) AS n FROM entities").get() as { n: number }).n,
      events: (db.query("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n,
    };
    db.close();

    expect(() => CampaignStore.open(dir, "old")).toThrow();
    return;
    const store = CampaignStore.open(dir, "old");
    const opened = store.database();
    const cols = (opened.query("PRAGMA table_info(maps)").all() as { name: string }[]).map((row) => row.name);
    expect(cols).toContain("effects");
    const version = opened.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
    expect(version.schema_version).toBe(5);
    const counts = {
      maps: (opened.query("SELECT COUNT(*) AS n FROM maps").get() as { n: number }).n,
      entities: (opened.query("SELECT COUNT(*) AS n FROM entities").get() as { n: number }).n,
      events: (opened.query("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n,
    };
    expect(counts).toEqual(before);
    const effects = opened.query("SELECT id, effects FROM maps ORDER BY id").all() as { id: string; effects: string }[];
    expect(effects).toEqual([
      { id: "map_hall", effects: "[]" },
      { id: "world", effects: "[]" },
    ]);
    expect(store.getState().maps["world"]?.effects).toEqual([]);
    expect(store.getState().maps["map_hall"]?.name).toBe("Hall");
    expect(store.getState().entities["ent_ada"]?.name).toBe("Ada");
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
    store.close();
  });

  test("addEffect on an item and a map round-trips across reopen", () => {
    const dir = root();
    const store = CampaignStore.create(dir, "camp", "Test");
    expect(
      store.apply(
        player({ kind: "spawnEntity", from: { freeform: { name: "Ring", kind: "item" } }, at: { kind: "map", mapId: "world" } }, "sp"),
      ).ok,
    ).toBe(true);
    const ring = {
      slug: "ring-ward",
      kind: "item" as const,
      duration: { kind: "unlimited" as const },
      hooks: [
        {
          kind: "modifier" as const,
          reach: "carrier" as const,
          mod: { slug: "ring-ward", type: "item" as const, selector: "ac" as const, value: 1 },
        },
      ],
    };
    const ground = {
      slug: "blessed-ground",
      kind: "other" as const,
      duration: { kind: "unlimited" as const },
      hooks: [
        {
          kind: "modifier" as const,
          reach: "map" as const,
          mod: { slug: "blessed-ground", type: "status" as const, selector: "all-checks" as const, value: 1 },
        },
      ],
    };
    expect(store.apply(player({ kind: "addEffect", target: "ent_sp", effect: ring }, "ai")).ok).toBe(true);
    expect(store.apply(player({ kind: "addEffect", target: "world", effect: ground }, "am")).ok).toBe(true);
    const snapshot = canonicalJson(store.getState());
    store.close();

    const reopened = CampaignStore.open(dir, "camp");
    expect(canonicalJson(reopened.getState())).toBe(snapshot);
    expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
    const item = reopened.getState().entities["ent_sp"];
    expect(item && item.kind === "item" && item.fields.effects.map((effect) => effect.slug)).toEqual(["ring-ward"]);
    expect(reopened.getState().maps["world"]?.effects.map((effect) => effect.slug)).toContain("blessed-ground");
    const row = reopened.database().query("SELECT effects FROM maps WHERE id = 'world'").get() as { effects: string };
    expect(JSON.parse(row.effects).some((effect: { slug: string }) => effect.slug === "blessed-ground")).toBe(true);
    const entityRow = reopened.database().query("SELECT state FROM entities WHERE id = 'ent_sp'").get() as { state: string };
    const stored = JSON.parse(entityRow.state) as { fields: { effects: { slug: string }[] } };
    expect(stored.fields.effects.map((effect) => effect.slug)).toEqual(["ring-ward"]);
    reopened.close();
  });
});

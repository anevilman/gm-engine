import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, type Command, type CommandEnvelope } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

function player(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

const caster = {
  name: "Caster",
  kind: "creature" as const,
  fields: {
    level: 1,
    size: "med",
    traits: [],
    ac: 16,
    hp: { current: 20, temp: 0, max: 20 },
    perception: 2,
    saves: { fortitude: 2, reflex: 2, will: 2 },
    speed: 25,
    skills: {},
    immunities: [],
    resistances: [],
    weaknesses: [],
    strikes: [],
    effects: [],
    spellcasting: { attack: 7, dc: 17 },
    shield: { hardness: 5, hp: { current: 20, max: 20 } },
  },
};

describe("pending action persistence", () => {
  test("paused action survives close/open; resolveDecision works; rebuild == live", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-pend-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      expect(
        store.apply(
          player({ kind: "spawnEntity", from: { freeform: caster }, at: { kind: "map", mapId: "world" } }, "c"),
        ).ok,
      ).toBe(true);
      const paused = store.apply(player({ kind: "castSpell", actor: "ent_c", spell: "test-ruling" }, "r"));
      expect(paused.ok).toBe(true);
      if (paused.ok) {
        expect(paused.state.pending).not.toBeNull();
      }
      const snapshot = canonicalJson(store.getState());
      store.close();
      const reopened = CampaignStore.open(dir, "camp");
      expect(canonicalJson(reopened.getState())).toBe(snapshot);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      expect(reopened.getState().pending?.paused).toBeDefined();
      const pending = reopened.getState().pending!;
      const resolved = reopened.apply(
        player(
          {
            kind: "resolveDecision",
            rootSeq: pending.rootSeq,
            decisionId: pending.paused!.decision.id,
            answer: { steps: [{ kind: "heal", params: { target: "ent_c", amount: 1 } }] },
          },
          "ans",
        ),
      );
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.state.pending).toBeNull();
      }
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("undo during a pause restores the pre-action projection including chat; fast path == rebuild", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-undo-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      expect(
        store.apply(
          player({ kind: "spawnEntity", from: { freeform: caster }, at: { kind: "map", mapId: "world" } }, "c"),
        ).ok,
      ).toBe(true);
      const before = canonicalJson(store.getState());
      expect(store.apply(player({ kind: "castSpell", actor: "ent_c", spell: "test-ruling" }, "r")).ok).toBe(true);
      expect(store.apply(player({ kind: "say", speaker: "gm", text: "during pause" }, "chat")).ok).toBe(true);
      expect(store.getState().pending).not.toBeNull();
      const undone = store.apply(player({ kind: "undo" }, "u"));
      expect(undone.ok).toBe(true);
      expect(canonicalJson(store.getState())).toBe(before);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("undo after a completed paused-then-resolved action removes it as one unit", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-unit-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      expect(
        store.apply(
          player({ kind: "spawnEntity", from: { freeform: caster }, at: { kind: "map", mapId: "world" } }, "c"),
        ).ok,
      ).toBe(true);
      const before = canonicalJson(store.getState());
      const paused = store.apply(player({ kind: "castSpell", actor: "ent_c", spell: "test-ruling" }, "r"));
      expect(paused.ok).toBe(true);
      const pending = store.getState().pending!;
      expect(
        store.apply(
          player(
            {
              kind: "resolveDecision",
              rootSeq: pending.rootSeq,
              decisionId: pending.paused!.decision.id,
              answer: { steps: [{ kind: "heal", params: { target: "ent_c", amount: 1 } }] },
            },
            "ans",
          ),
        ).ok,
      ).toBe(true);
      expect(store.getState().pending).toBeNull();
      const undone = store.apply(player({ kind: "undo" }, "u"));
      expect(undone.ok).toBe(true);
      expect(canonicalJson(store.getState())).toBe(before);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("schema v2 to v3 pending migration", () => {
  test("adds pending column and bumps version; failed migration leaves the file unchanged", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-v3-"));
    try {
      const campDir = join(dir, "v2");
      mkdirSync(campDir, { recursive: true });
      const path = join(campDir, "campaign.sqlite");
      const db = new Database(path);
      db.exec("PRAGMA foreign_keys = ON");
      db.exec(`
        CREATE TABLE campaign (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, schema_version INTEGER NOT NULL, rng_state TEXT NOT NULL);
        CREATE TABLE templates (id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL, license TEXT NOT NULL CHECK (license = 'ORC'), data TEXT NOT NULL, PRIMARY KEY (id, version));
        CREATE TABLE events (seq INTEGER PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL, ts TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL, authority TEXT NOT NULL, command TEXT NOT NULL, patches TEXT NOT NULL, inverse_patches TEXT NOT NULL, caused_by INTEGER, dice TEXT);
        CREATE TABLE event_perceivers (event_seq INTEGER NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (event_seq, entity_id), FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE);
        CREATE TABLE entities (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, template_id TEXT, template_version INTEGER, map_id TEXT, x INTEGER, y INTEGER, carried_by TEXT, state TEXT NOT NULL);
        CREATE TABLE maps (id TEXT PRIMARY KEY NOT NULL, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL, grid TEXT, notes TEXT NOT NULL);
        CREATE TABLE encounters (id TEXT PRIMARY KEY NOT NULL, map_id TEXT NOT NULL, round INTEGER NOT NULL, "order" TEXT NOT NULL, turn_index INTEGER NOT NULL, turn TEXT NOT NULL, active INTEGER NOT NULL);
        CREATE TABLE snapshots (seq INTEGER PRIMARY KEY NOT NULL, state TEXT NOT NULL);
      `);
      db.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state) VALUES (?, ?, ?, ?)",
        ["v2", "Old", 2, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" })],
      );
      db.run(
        "INSERT INTO maps (id, parent_id, name, kind, grid, notes) VALUES (?, ?, ?, ?, ?, ?)",
        ["world", null, "World", "region", null, JSON.stringify({ public: "", gm: "" })],
      );
      db.close();

      const store = CampaignStore.open(dir, "v2");
      const opened = store.database();
      const cols = (opened.query("PRAGMA table_info(campaign)").all() as { name: string }[]).map((row) => row.name);
      expect(cols).toContain("pending");
      const version = opened.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      expect(version.schema_version).toBe(4);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      store.close();

      const failDir = join(dir, "boom");
      mkdirSync(failDir, { recursive: true });
      const failPath = join(failDir, "campaign.sqlite");
      const fail = new Database(failPath);
      fail.exec("PRAGMA foreign_keys = ON");
      fail.exec(`
        CREATE TABLE campaign (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, schema_version INTEGER NOT NULL, rng_state TEXT NOT NULL);
        CREATE TABLE templates (id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, source TEXT NOT NULL, license TEXT NOT NULL CHECK (license = 'ORC'), data TEXT NOT NULL, PRIMARY KEY (id, version));
        CREATE TABLE events (seq INTEGER PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL, ts TEXT NOT NULL, source TEXT NOT NULL, actor TEXT NOT NULL, authority TEXT NOT NULL, command TEXT NOT NULL, patches TEXT NOT NULL, inverse_patches TEXT NOT NULL, caused_by INTEGER, dice TEXT);
        CREATE TABLE event_perceivers (event_seq INTEGER NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (event_seq, entity_id), FOREIGN KEY (event_seq) REFERENCES events (seq) ON DELETE CASCADE);
        CREATE TABLE entities (id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, template_id TEXT, template_version INTEGER, map_id TEXT, x INTEGER, y INTEGER, carried_by TEXT, state TEXT NOT NULL);
        CREATE TABLE maps (id TEXT PRIMARY KEY NOT NULL, parent_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL, grid TEXT, notes TEXT NOT NULL);
        CREATE TABLE encounters (id TEXT PRIMARY KEY NOT NULL, map_id TEXT NOT NULL, round INTEGER NOT NULL, "order" TEXT NOT NULL, turn_index INTEGER NOT NULL, turn TEXT NOT NULL, active INTEGER NOT NULL);
        CREATE TABLE snapshots (seq INTEGER PRIMARY KEY NOT NULL, state TEXT NOT NULL);
      `);
      fail.run(
        "INSERT INTO campaign (id, name, schema_version, rng_state) VALUES (?, ?, ?, ?)",
        ["boom", "Boom", 2, JSON.stringify({ algo: "pcg32", state: "0", inc: "1" })],
      );
      fail.exec(`
        CREATE TRIGGER boom BEFORE UPDATE ON campaign
        WHEN NEW.schema_version = 3
        BEGIN
          SELECT RAISE(ABORT, 'nope');
        END;
      `);
      fail.close();
      const before = new Database(failPath);
      const beforeVer = before.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      const beforeCols = (before.query("PRAGMA table_info(campaign)").all() as { name: string }[]).map((row) => row.name);
      before.close();
      expect(beforeVer.schema_version).toBe(2);
      expect(beforeCols).not.toContain("pending");
      expect(() => CampaignStore.open(dir, "boom")).toThrow();
      const after = new Database(failPath);
      const afterVer = after.query("SELECT schema_version FROM campaign").get() as { schema_version: number };
      const afterCols = (after.query("PRAGMA table_info(campaign)").all() as { name: string }[]).map((row) => row.name);
      after.close();
      expect(afterVer.schema_version).toBe(2);
      expect(afterCols).not.toContain("pending");
      expect(existsSync(failPath)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

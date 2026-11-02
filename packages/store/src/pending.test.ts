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
  test("Shield Block pause survives close/open; rebuild == live with activity in flight", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-sb-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      expect(
        store.apply(player({ kind: "spawnEntity", from: { freeform: caster }, at: { kind: "map", mapId: "world" } }, "c")).ok,
      ).toBe(true);
      expect(store.apply(player({ kind: "raiseShield", actor: "ent_c" }, "rs")).ok).toBe(true);
      const paused = store.apply(player({ kind: "damage", target: "ent_c", amount: 8, type: "slashing" }, "d"));
      expect(paused.ok).toBe(true);
      if (paused.ok) {
        expect(paused.state.pending?.paused?.decision.prompt).toBe("Shield Block");
        expect(Object.values(paused.state.entities).some((entity) => entity.kind === "activity")).toBe(true);
      }
      const beforeClose = store.getState();
      const pendingBefore = beforeClose.pending!;
      const activityBefore = beforeClose.entities[pendingBefore.paused!.activityId];
      expect(activityBefore && activityBefore.kind === "activity").toBe(true);
      const stepBefore = activityBefore && activityBefore.kind === "activity" ? activityBefore.fields.step : -1;
      const stepsRunBefore = activityBefore && activityBefore.kind === "activity" ? activityBefore.fields.stepsRun : -1;
      const rngBefore = canonicalJson(beforeClose.rng);
      const eventsBefore = store.eventsAfter(0);
      const seqBefore = eventsBefore[eventsBefore.length - 1]?.seq ?? 0;
      const rolledBefore = eventsBefore.filter((event) => event.command.type === "damageRolled").length;
      expect(stepBefore).toBeGreaterThan(0);
      expect(rolledBefore).toBe(1);
      const snapshot = canonicalJson(beforeClose);
      const eventCount = eventsBefore.length;
      store.close();
      const reopened = CampaignStore.open(dir, "camp");
      expect(canonicalJson(reopened.getState())).toBe(snapshot);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      expect(reopened.eventsAfter(0).length).toBe(eventCount);
      expect(reopened.getState().pending?.paused?.decision.prompt).toBe("Shield Block");
      const pending = reopened.getState().pending!;
      const activity = reopened.getState().entities[pending.paused!.activityId];
      expect(activity && activity.kind === "activity" && activity.fields.step).toBe(stepBefore);
      expect(activity && activity.kind === "activity" && activity.fields.stepsRun).toBe(stepsRunBefore);
      expect(canonicalJson(reopened.getState().rng)).toBe(rngBefore);
      expect(reopened.eventsAfter(0)[reopened.eventsAfter(0).length - 1]?.seq).toBe(seqBefore);
      const rootSeq = activity && activity.kind === "activity" ? activity.fields.rootSeq : 0;
      const resolved = reopened.apply(
        player({ kind: "resolveDecision", rootSeq, decisionId: pending.paused!.decision.id, answer: { optionId: "use" } }, "use"),
      );
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.state.pending).toBeNull();
        const bearer = resolved.state.entities["ent_c"];
        expect(bearer && bearer.kind !== "item" && bearer.kind !== "feature" && bearer.kind !== "activity" && bearer.fields.hp.current).toBe(17);
      }
      const added = reopened.eventsAfter(seqBefore);
      expect(added.map((event) => event.command.type)).toEqual([
        "decisionResolved",
        "activityAdjusted",
        "activityAdvanced",
        "damageDealt",
        "activityAdvanced",
        "removeEffect",
        "activityAdvanced",
        "activityAdvanced",
        "damageDealt",
        "activityAdvanced",
      ]);
      expect(added.every((event) => event.dice === null)).toBe(true);
      expect(added.some((event) => event.command.type === "damageRolled" || event.command.type === "startActivity")).toBe(false);
      expect(reopened.eventsAfter(0).filter((event) => event.command.type === "damageRolled")).toHaveLength(rolledBefore);
      expect(canonicalJson(reopened.getState().rng)).toBe(rngBefore);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
      const activity = reopened.getState().entities[pending.paused!.activityId];
      const rootSeq = activity && activity.kind === "activity" ? activity.fields.rootSeq : 0;
      const resolved = reopened.apply(
        player(
          {
            kind: "resolveDecision",
            rootSeq,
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

  test("undo of a Shield Block pause restores the pre-action projection; fast path == rebuild", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-sb-undo-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Test");
      expect(
        store.apply(player({ kind: "spawnEntity", from: { freeform: caster }, at: { kind: "map", mapId: "world" } }, "c")).ok,
      ).toBe(true);
      expect(store.apply(player({ kind: "raiseShield", actor: "ent_c" }, "rs")).ok).toBe(true);
      const before = canonicalJson(store.getState());
      const paused = store.apply(player({ kind: "damage", target: "ent_c", amount: 8, type: "slashing" }, "d"));
      expect(paused.ok).toBe(true);
      if (paused.ok) {
        expect(paused.state.pending?.paused?.decision.prompt).toBe("Shield Block");
        expect(Object.values(paused.state.entities).some((entity) => entity.kind === "activity")).toBe(true);
      }
      const undone = store.apply(player({ kind: "undo" }, "u"));
      expect(undone.ok).toBe(true);
      expect(canonicalJson(store.getState())).toBe(before);
      expect(store.getState().pending).toBeNull();
      expect(Object.values(store.getState().entities).some((entity) => entity.kind === "activity")).toBe(false);
      expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
      expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
      store.close();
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
      const activity = store.getState().entities[pending.paused!.activityId];
      const rootSeq = activity && activity.kind === "activity" ? activity.fields.rootSeq : 0;
      expect(
        store.apply(
          player(
            {
              kind: "resolveDecision",
              rootSeq,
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
      expect(version.schema_version).toBe(5);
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

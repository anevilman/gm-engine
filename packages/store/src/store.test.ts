import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, mapChildren, type Command, type CommandEnvelope } from "@gm-engine/core";
import { CampaignStore, type StoreOptions } from "./campaign-store.ts";

const dirs: string[] = [];

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "gm-store-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function player(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
  };
}

function open(opts?: StoreOptions): { store: CampaignStore; dir: string } {
  const dir = root();
  const store = CampaignStore.create(dir, "camp", "Test", opts);
  return { store, dir };
}

describe("campaign store", () => {
  test("schema, WAL, foreign keys, and perceiver cascade", () => {
    const { store } = open();
    const db = store.database();
    const journal = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
    const fk = db.query("PRAGMA foreign_keys").get() as { foreign_keys: number };
    expect(journal.journal_mode).toBe("wal");
    expect(fk.foreign_keys).toBe(1);
    const tables = (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
    expect(tables).toEqual(["campaign", "encounters", "entities", "event_perceivers", "events", "maps", "snapshots", "templates"]);
    const indexes = db.query("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'event_perceivers'").all() as { name: string }[];
    expect(indexes.map((row) => row.name)).toContain("event_perceivers_entity_id");

    const spawned = store.apply(player({ kind: "spawnEntity", from: { freeform: { name: "Ada", kind: "pc" } }, at: { kind: "map", mapId: "world" } }, "ada"));
    expect(spawned.ok).toBe(true);
    const said = store.apply(player({ kind: "say", speaker: "ent_ada", text: "hello" }, "hi"));
    expect(said.ok).toBe(true);
    if (said.ok) {
      expect(said.events[0]?.patches).toEqual([]);
      expect(said.events[0]?.perceivers).toContain("ent_ada");
    }
    const before = db.query("SELECT COUNT(*) AS n FROM event_perceivers").get() as { n: number };
    expect(before.n).toBeGreaterThan(0);
    db.run("DELETE FROM events WHERE seq = 2");
    const after = db.query("SELECT COUNT(*) AS n FROM event_perceivers WHERE event_seq = 2").get() as { n: number };
    expect(after.n).toBe(0);
    store.close();
  });

  test("projection commit is atomic with the event insert", () => {
    const { store } = open({
      beforeCommit: () => {
        throw new Error("boom");
      },
    });
    const before = canonicalJson(store.getState());
    expect(() => store.apply(player({ kind: "say", speaker: "gm", text: "hi" }, "hi"))).toThrow("boom");
    expect(canonicalJson(store.getState())).toBe(before);
    expect(store.eventsAfter(0)).toHaveLength(0);
    const live = store.readLive();
    expect(canonicalJson(live)).toBe(before);
    store.close();
  });

  test("undo restores the pre-action projection and matches rebuild", () => {
    const { store } = open({ snapshotEvery: 2 });
    expect(store.apply(player({ kind: "createMap", parentMapId: "world", name: "Town", mapKind: "settlement" }, "town")).ok).toBe(true);
    expect(store.apply(player({ kind: "spawnEntity", from: { freeform: { name: "Ada", kind: "pc" } }, at: { kind: "map", mapId: "map_town" } }, "ada")).ok).toBe(true);
    const before = canonicalJson(store.getState());
    const edited = store.apply(
      player(
        {
          kind: "override",
          inner: { kind: "setField", id: "ent_ada", path: "fields.hp.current", value: 0 },
        },
        "drop",
      ),
    );
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.events[0]?.authority).toBe("override");
    }
    const undone = store.apply(player({ kind: "undo" }, "undo1"));
    expect(undone.ok).toBe(true);
    if (undone.ok) {
      expect(undone.resync).toBe(true);
      expect(undone.backupPath && existsSync(undone.backupPath)).toBe(true);
    }
    expect(canonicalJson(store.getState())).toBe(before);
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
    store.close();
  });

  test("rewind deletes later events, perceivers, and snapshots, and keeps a backup", () => {
    const { store, dir } = open({ snapshotEvery: 2 });
    for (const [id, name] of [["m1", "Town"], ["m2", "Inn"], ["m3", "Cellar"], ["m4", "Loft"]] as const) {
      const parent = id === "m1" ? "world" : `map_${id === "m2" ? "m1" : id === "m3" ? "m2" : "m3"}`;
      expect(store.apply(player({ kind: "createMap", parentMapId: parent, name, mapKind: "site" }, id)).ok).toBe(true);
    }
    expect(store.eventsAfter(0)).toHaveLength(4);
    const snapsBefore = store.database().query("SELECT seq FROM snapshots ORDER BY seq").all() as { seq: number }[];
    expect(snapsBefore.map((row) => row.seq)).toEqual([0, 2, 4]);
    const rewound = store.apply(player({ kind: "rewind", toSeq: 2 }, "rw"));
    expect(rewound.ok).toBe(true);
    expect(store.eventsAfter(0).map((event) => event.seq)).toEqual([1, 2]);
    const snaps = store.database().query("SELECT seq FROM snapshots ORDER BY seq").all() as { seq: number }[];
    expect(snaps.map((row) => row.seq)).toEqual([0, 2]);
    const perceivers = store.database().query("SELECT event_seq FROM event_perceivers WHERE event_seq > 2").all();
    expect(perceivers).toHaveLength(0);
    expect(store.getState().maps["map_m3"]).toBeUndefined();
    expect(store.getState().maps["map_m2"]?.name).toBe("Inn");
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    const backups = readdirSync(join(dir, "camp", "backups"));
    expect(backups.some((name) => name.includes("pre-rewind-2"))).toBe(true);
    store.close();
  });

  test("a failed backup aborts rewind and undo", () => {
    const { store } = open({
      backupImpl: () => {
        throw new Error("disk full");
      },
    });
    expect(store.apply(player({ kind: "say", speaker: "gm", text: "one" }, "s1")).ok).toBe(true);
    expect(store.apply(player({ kind: "say", speaker: "gm", text: "two" }, "s2")).ok).toBe(true);
    const before = canonicalJson(store.getState());
    const rewound = store.apply(player({ kind: "rewind", toSeq: 1 }, "rw"));
    expect(rewound.ok).toBe(false);
    if (!rewound.ok) {
      expect(rewound.reason).toBe("backupFailed");
    }
    expect(store.eventsAfter(0)).toHaveLength(2);
    expect(canonicalJson(store.getState())).toBe(before);
    const undone = store.apply(player({ kind: "undo" }, "ud"));
    expect(undone.ok).toBe(false);
    if (!undone.ok) {
      expect(undone.reason).toBe("backupFailed");
    }
    expect(store.eventsAfter(0)).toHaveLength(2);
    store.close();
  });

  test("restart and branch keep the same projection", () => {
    const dir = root();
    const store = CampaignStore.create(dir, "camp", "Test");
    expect(store.apply(player({ kind: "createMap", parentMapId: "world", name: "Town", mapKind: "settlement" }, "town")).ok).toBe(true);
    expect(store.apply(player({ kind: "narrate", text: "A town." }, "n")).ok).toBe(true);
    const snapshot = canonicalJson(store.getState());
    store.close();
    const reopened = CampaignStore.open(dir, "camp");
    expect(canonicalJson(reopened.getState())).toBe(snapshot);
    expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
    const branched = reopened.branch("camp_b");
    expect(existsSync(branched.path)).toBe(true);
    const copy = CampaignStore.open(dir, "camp_b");
    expect(copy.getState().campaignId).toBe("camp_b");
    expect(copy.getState().maps["map_town"]?.name).toBe("Town");
    expect(copy.eventsAfter(0)).toHaveLength(2);
    expect(canonicalJson({ ...copy.getState(), campaignId: "camp" })).toBe(snapshot);
    copy.close();
    reopened.close();
  });

  test("map tree, world root, and sibling order survive reopen", () => {
    const dir = root();
    const store = CampaignStore.create(dir, "camp", "Test");
    expect(store.apply(player({ kind: "createMap", parentMapId: "world", name: "Bravo", mapKind: "site" }, "b")).ok).toBe(true);
    expect(store.apply(player({ kind: "createMap", parentMapId: "world", name: "Alpha", mapKind: "site" }, "a")).ok).toBe(true);
    expect(store.apply(player({ kind: "createMap", name: "Wilds", mapKind: "region" }, "wilds")).ok).toBe(true);
    expect(store.apply(player({ kind: "setWorldMap", mapId: "map_wilds" }, "root")).ok).toBe(true);
    expect(store.apply(player({ kind: "moveMap", mapId: "map_b", newParent: "map_wilds" }, "mv")).ok).toBe(true);
    const live = canonicalJson(store.getState());
    const row = store.database().query("SELECT world_map_id FROM campaign").get() as { world_map_id: string };
    expect(row.world_map_id).toBe("map_wilds");
    const parent = store.database().query("SELECT parent_map_id, link_seq FROM maps WHERE id = ?").get("map_b") as {
      parent_map_id: string;
      link_seq: number;
    };
    expect(parent.parent_map_id).toBe("map_wilds");
    expect(parent.link_seq).toBeGreaterThan(0);
    store.close();
    const reopened = CampaignStore.open(dir, "camp");
    expect(canonicalJson(reopened.getState())).toBe(live);
    expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
    expect(mapChildren(reopened.getState(), "map_wilds")).toEqual(["map_b"]);
    expect(mapChildren(reopened.getState(), "world")).toEqual(["map_a"]);
    reopened.close();
  });

  test("the next spawn reads a new template version and the older instance stays", () => {
    const { store } = open();
    const first = store.apply(
      player(
        { kind: "spawnEntity", from: { templateId: "goblin-warrior" }, at: { kind: "map", mapId: "world" }, name: "Old" },
        "old",
      ),
    );
    expect(first.ok).toBe(true);
    const older = store.getState().entities["ent_old"];
    expect(older?.templateId).toBe("goblin-warrior");
    expect(older?.templateVersion).toBe(1);
    expect(older?.kind).toBe("creature");
    if (older && older.kind === "creature") {
      expect(older.fields.hp.max).toBe(6);
    }
    const db = store.database();
    const row = db.query("SELECT source, data FROM templates WHERE id = ? AND version = 1").get("goblin-warrior") as {
      source: string;
      data: string;
    };
    const data = JSON.parse(row.data) as { hp: { current: number; temp: number; max: number } };
    data.hp = { current: 9, temp: 0, max: 9 };
    db.run("INSERT INTO templates (id, kind, version, source, license, data) VALUES (?, ?, ?, ?, ?, ?)", [
      "goblin-warrior",
      "creature",
      2,
      row.source,
      "ORC",
      JSON.stringify(data),
    ]);
    const second = store.apply(
      player(
        { kind: "spawnEntity", from: { templateId: "goblin-warrior" }, at: { kind: "map", mapId: "world" }, name: "New" },
        "new",
      ),
    );
    expect(second.ok).toBe(true);
    const still = store.getState().entities["ent_old"];
    const newer = store.getState().entities["ent_new"];
    expect(still?.templateVersion).toBe(1);
    if (still && still.kind === "creature") {
      expect(still.fields.hp.max).toBe(6);
    }
    expect(newer?.templateVersion).toBe(2);
    if (newer && newer.kind === "creature") {
      expect(newer.fields.hp.max).toBe(9);
    }
    store.close();
  });

  test("a second template version does not retarget instances", () => {
    const { store } = open();
    const db = store.database();
    db.run(
      "INSERT INTO templates (id, kind, version, source, license, data) VALUES (?, ?, ?, ?, ?, ?)",
      ["goblin", "creature", 1, "{}", "ORC", "{}"],
    );
    db.run(
      `INSERT INTO entities (id, kind, template_id, template_version, map_id, x, y, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ["e1", "creature", "goblin", 1, "world", null, null, JSON.stringify({ id: "e1" })],
    );
    db.run(
      "INSERT INTO templates (id, kind, version, source, license, data) VALUES (?, ?, ?, ?, ?, ?)",
      ["goblin", "creature", 2, "{}", "ORC", "{\"name\":\"v2\"}"],
    );
    const row = db.query("SELECT template_version FROM entities WHERE id = ?").get("e1") as { template_version: number };
    expect(row.template_version).toBe(1);
    const versions = db.query("SELECT version FROM templates WHERE id = ? ORDER BY version").all("goblin") as { version: number }[];
    expect(versions.map((item) => item.version)).toEqual([1, 2]);
    expect(() =>
      db.run("INSERT INTO templates (id, kind, version, source, license, data) VALUES (?, ?, ?, ?, ?, ?)", [
        "bad",
        "creature",
        1,
        "{}",
        "OGL",
        "{}",
      ]),
    ).toThrow();
    store.close();
  });

  test("initial rebuild matches the live world root", () => {
    const { store } = open();
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    const live = store.getState();
    expect(canonicalJson(live)).toBe(canonicalJson(store.readLive()));
    expect(live.rng.algo).toBe("pcg32");
    expect(live.maps["world"]?.kind).toBe("region");
    store.close();
  });

  test("map background persists across reopen", () => {
    const { store, dir } = open();
    const created = store.apply(
      player(
        {
          kind: "createMap",
          parentMapId: "world",
          name: "Cellar",
          mapKind: "battlemap",
          grid: { cols: 4, rows: 4, squareFt: 5, blocked: [] },
          background: { asset: "/assets/placeholder-battlemap-cellar.jpg" },
        },
        "cellar",
      ),
    );
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.state.maps["map_cellar"]?.background).toEqual({ asset: "/assets/placeholder-battlemap-cellar.jpg" });
    }
    store.close();
    const reopened = CampaignStore.open(dir, "camp");
    expect(reopened.getState().maps["map_cellar"]?.background).toEqual({
      asset: "/assets/placeholder-battlemap-cellar.jpg",
    });
    expect(canonicalJson(reopened.getState())).toBe(canonicalJson(reopened.readLive()));
    reopened.close();
  });
});

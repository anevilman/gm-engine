import { describe, expect, test } from "bun:test";
import { canonicalJson } from "./canonical.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { applyInverseHistory } from "./patch.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, WorldState } from "./types.ts";

type PlayerCharacter = Extract<Entity, { fields: { hp: { current: number } } }> & { kind: "pc" };

function env(
  command: unknown,
  cmdId = "c1",
  extra: Partial<CommandEnvelope> = {},
): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command: command as Command,
    ...extra,
  };
}

function ai(command: unknown, cmdId = "ai1"): CommandEnvelope {
  return {
    cmdId,
    source: "ai",
    actor: { kind: "ai", agent: "director" },
    visibility: "all",
    command: command as Command,
  };
}

function engine(command: unknown, cmdId = "en1"): CommandEnvelope {
  return {
    cmdId,
    source: "engine",
    actor: { kind: "engine" },
    visibility: "all",
    command: command as Command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function pc(id: string, hp = 10): PlayerCharacter {
  return {
    id,
    name: id,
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
      hp: { current: hp, temp: 0, max: hp },
      perception: 2,
      saves: { fortitude: 2, reflex: 2, will: 2 },
      speed: 25,
      skills: {},
      immunities: [],
      resistances: [],
      weaknesses: [],
      strikes: [],
      conditions: [],
    },
  };
}

describe("execute world commands", () => {
  test("rejects a bad envelope", () => {
    const state = initialWorldState("camp", "Test");
    const result = execute(state, { cmdId: "x", source: "player", command: { kind: "nope" } });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("schema");
    }
  });

  test("createMap, rename via editMap, reparent, and reject a cycle", () => {
    let state = initialWorldState("camp", "Test");
    const created = must(execute(state, env({ kind: "createMap", parentId: "world", name: "Town", mapKind: "settlement" }, "town")));
    state = created.state;
    const townId = "map_town";
    expect(state.maps[townId]?.name).toBe("Town");
    expect(state.maps[townId]?.parentId).toBe("world");
    expect(created.events[0]?.patches.length).toBeGreaterThan(0);
    expect(created.events[0]?.dice).toBeNull();

    const renamed = must(
      execute(
        state,
        env({ kind: "editMap", mapId: townId, patch: [{ op: "set", path: ["name"], value: "Millbrook" }] }, "rename"),
      ),
    );
    expect(renamed.state.maps[townId]?.name).toBe("Millbrook");

    const inn = must(
      execute(renamed.state, env({ kind: "createMap", parentId: townId, name: "Inn", mapKind: "site" }, "inn")),
    );
    const cycle = execute(
      inn.state,
      env({ kind: "moveMap", mapId: townId, newParent: "map_inn" }, "cycle"),
    );
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) {
      expect(cycle.reason).toBe("mapCycle");
    }
    expect(inn.state.maps[townId]?.parentId).toBe("world");
  });

  test("spawn, move, carry, notes lint, say, and perceivers", () => {
    let state = initialWorldState("camp", "Test");
    state = must(
      execute(
        state,
        env(
          {
            kind: "createMap",
            parentId: "world",
            name: "Cellar",
            mapKind: "room",
            grid: { cols: 3, rows: 3, squareFt: 5, blocked: [{ x: 0, y: 0 }] },
          },
          "cellar",
        ),
      ),
    ).state;
    const spawned = must(
      execute(
        state,
        env(
          {
            kind: "spawnEntity",
            from: { freeform: { name: "Ada", kind: "pc" } },
            at: { kind: "map", mapId: "world" },
          },
          "ada",
        ),
      ),
    );
    state = spawned.state;
    const ada = state.entities["ent_ada"];
    expect(ada?.kind).toBe("pc");
    expect(ada?.fields && "hp" in ada.fields && ada.fields.hp.current).toBe(1);

    const blocked = execute(
      state,
      env({ kind: "moveEntity", id: "ent_ada", to: { kind: "map", mapId: "map_cellar", at: { x: 0, y: 0 } } }, "blk"),
    );
    expect(blocked.ok).toBe(false);

    state = must(
      execute(
        state,
        env({ kind: "moveEntity", id: "ent_ada", to: { kind: "map", mapId: "map_cellar", at: { x: 1, y: 1 } } }, "mv"),
      ),
    ).state;
    expect(state.entities["ent_ada"]?.location).toEqual({ kind: "map", mapId: "map_cellar", at: { x: 1, y: 1 } });

    const goblin = must(
      execute(
        state,
        env({ kind: "spawnEntity", from: { freeform: { name: "Gob", kind: "creature" } }, at: { kind: "map", mapId: "map_cellar" } }, "gob"),
      ),
    );
    state = goblin.state;
    const self = execute(
      state,
      env({ kind: "moveEntity", id: "ent_ada", to: { kind: "carried", by: "ent_ada" } }, "self"),
    );
    expect(self.ok).toBe(false);

    const noted = must(
      execute(
        state,
        env({ kind: "editNotes", id: "ent_ada", which: "public", text: "limps, and has 12 hp left" }, "note"),
      ),
    );
    expect(noted.warnings.some((warning) => warning.includes("12 hp"))).toBe(true);
    expect(noted.events[0]?.patches).toEqual([
      expect.objectContaining({ op: "set", path: ["entities", "ent_ada", "notes", "public"] }),
    ]);

    const said = must(
      execute(noted.state, env({ kind: "say", speaker: "ent_ada", text: "hello" }, "hi")),
    );
    expect(said.events[0]?.patches).toEqual([]);
    expect(said.events[0]?.dice).toBeNull();
    expect(said.events[0]?.command.type).toBe("say");
    expect(said.events[0]?.perceivers).toContain("ent_ada");
    expect(said.events[0]?.perceivers).toContain("ent_gob");

    const hidden = must(
      execute(said.state, env({ kind: "narrate", text: "secret" }, "sec", { visibility: "gm" })),
    );
    expect(hidden.events[0]?.perceivers).toEqual([]);
  });

  test("player setField needs override; hp 0 derives dying or dead; hp below 0 rejects", () => {
    let state = initialWorldState("camp", "Test");
    state = {
      ...state,
      entities: {
        ent_pc: pc("ent_pc", 10),
        ent_creature: { ...pc("ent_creature", 8), kind: "creature" as const, name: "Wolf" },
      },
    };
    const direct = execute(
      state,
      env({ kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 0 }, "raw"),
    );
    expect(direct.ok).toBe(false);
    if (!direct.ok) {
      expect(direct.reason).toBe("requiresOverride");
    }

    const dropped = must(
      execute(
        state,
        env(
          {
            kind: "override",
            inner: { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 0 },
          },
          "drop",
        ),
      ),
    );
    const hero = dropped.state.entities["ent_pc"];
    expect(hero?.kind === "pc" && hero.fields.conditions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: "dying", value: 1 }),
        expect.objectContaining({ slug: "unconscious" }),
      ]),
    );
    const derived = dropped.events.filter((event) => event.source === "engine");
    expect(derived.length).toBeGreaterThan(0);
    expect(derived[0]?.causedBy).toBe(dropped.events[0]?.seq);
    expect(derived.every((event) => event.dice === null)).toBe(true);
    expect(dropped.events[0]?.authority).toBe("override");

    const killed = must(
      execute(
        state,
        env(
          {
            kind: "override",
            inner: { kind: "setField", id: "ent_creature", path: "fields.hp.current", value: 0 },
          },
          "kill",
        ),
      ),
    );
    const wolf = killed.state.entities["ent_creature"];
    expect(wolf?.kind === "creature" && wolf.fields.conditions.some((condition) => condition.slug === "dead")).toBe(true);

    const negative = execute(
      state,
      env(
        {
          kind: "override",
          inner: { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: -1 },
        },
        "neg",
      ),
    );
    expect(negative.ok).toBe(false);
    if (!negative.ok) {
      expect(negative.reason).toBe("invariant");
    }
    expect(state.entities["ent_pc"]?.kind === "pc" && state.entities["ent_pc"].fields.hp.current).toBe(10);
  });

  test("fold is deterministic and inverse patches restore the prior state", () => {
    let state = initialWorldState("camp", "Test");
    const events = [];
    const steps = [
      env({ kind: "createMap", parentId: "world", name: "Town", mapKind: "settlement" }, "t"),
      env({ kind: "spawnEntity", from: { freeform: { name: "Ada", kind: "npc" } }, at: { kind: "map", mapId: "world" } }, "a"),
      env({ kind: "say", speaker: "gm", text: "The road is quiet." }, "s"),
    ];
    for (const step of steps) {
      const result = must(execute(state, step));
      events.push(...result.events);
      state = result.state;
    }
    const initial = initialWorldState("camp", "Test");
    expect(canonicalJson(fold(initial, events))).toBe(canonicalJson(state));
    expect(canonicalJson(fold(initial, events))).toBe(canonicalJson(fold(initial, events)));
    const undone = applyInverseHistory(state, events, 0);
    expect(canonicalJson(normalize(undone))).toBe(canonicalJson(initial));
  });

  test("killEntity sets dead and a pinned path blocks AI only", () => {
    let state = initialWorldState("camp", "Test");
    state = { ...state, entities: { ent_pc: pc("ent_pc", 12) } };
    const killed = must(execute(state, env({ kind: "killEntity", id: "ent_pc" }, "k")));
    const body = killed.state.entities["ent_pc"];
    expect(body?.kind === "pc" && body.fields.conditions.some((condition) => condition.slug === "dead")).toBe(true);

    const pinned = must(execute(state, env({ kind: "pin", id: "ent_pc", path: "fields.hp.current" }, "pin")));
    const aiWrite = execute(
      pinned.state,
      ai({ kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 3 }, "aihp"),
    );
    expect(aiWrite.ok).toBe(false);
    if (!aiWrite.ok) {
      expect(aiWrite.reason).toBe("pinnedByPlayer");
    }
    const engineWrite = must(
      execute(pinned.state, engine({ kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 3 }, "ehp")),
    );
    expect(engineWrite.state.entities["ent_pc"]?.kind === "pc" && engineWrite.state.entities["ent_pc"].fields.hp.current).toBe(3);
  });

  test("dead participants leave initiative and actions clamp", () => {
    let state = initialWorldState("camp", "Test");
    const hero = pc("ent_pc", 10);
    const wolf = { ...pc("ent_wolf", 6), kind: "creature" as const, name: "Wolf" };
    state = {
      ...state,
      entities: { ent_pc: hero, ent_wolf: wolf },
      encounter: {
        mapId: "world",
        round: 1,
        order: ["ent_pc", "ent_wolf"],
        turnIndex: 1,
        turn: { actionsLeft: 5, reactionAvailable: {}, attacksThisTurn: 0 },
      },
    };
    const result = must(
      execute(
        state,
        env(
          { kind: "override", inner: { kind: "setField", id: "ent_wolf", path: "fields.hp.current", value: 0 } },
          "down",
        ),
      ),
    );
    expect(result.state.encounter?.order).toEqual(["ent_pc"]);
    expect(result.state.encounter?.turn.actionsLeft).toBeLessThanOrEqual(3);
  });
});

function normalize(state: WorldState): WorldState {
  return JSON.parse(canonicalJson(state)) as WorldState;
}

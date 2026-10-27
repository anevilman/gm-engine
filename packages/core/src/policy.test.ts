import { describe, expect, test } from "bun:test";
import { policy } from "./policy.ts";
import type { Actor, Command, Entity, Source, WorldState } from "./types.ts";
import { initialWorldState } from "./state.ts";

const actors: Record<Source, Actor> = {
  player: { kind: "player", playerId: "local" },
  ai: { kind: "ai", agent: "director" },
  engine: { kind: "engine" },
};

function pc(id: string, pins: string[] = []): Entity {
  return {
    id,
    name: id,
    kind: "pc",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "player", playerId: "local" },
    pins,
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
      conditions: [],
    },
  };
}

function base(): WorldState {
  const state = initialWorldState("camp", "Test");
  state.entities["ent_pc"] = pc("ent_pc", ["fields.hp.current", "notes.gm"]);
  state.entities["ent_bystander"] = pc("ent_bystander");
  return state;
}

function fighting(state: WorldState): WorldState {
  return {
    ...state,
    encounter: {
      mapId: "world",
      round: 1,
      order: ["ent_pc"],
      turnIndex: 0,
      turn: { actionsLeft: 3, reactionAvailable: {}, attacksThisTurn: 0 },
    },
  };
}

function decide(state: WorldState, source: Source, command: Command) {
  return policy(state, source, actors[source], command);
}

describe("policy table", () => {
  test("narrative commands are allowed for player, AI, and engine", () => {
    const state = base();
    const commands: Command[] = [
      { kind: "say", speaker: "gm", text: "hello" },
      { kind: "narrate", text: "The inn is quiet." },
      { kind: "createMap", parentId: "world", name: "Town", mapKind: "settlement" },
      { kind: "editMap", mapId: "world", patch: [{ op: "set", path: ["notes", "public"], value: "home" }] },
      { kind: "moveMap", mapId: "town", newParent: "world" },
      { kind: "editNotes", id: "ent_bystander", which: "public", text: "wary" },
      {
        kind: "spawnEntity",
        from: { freeform: { name: "Dog", kind: "creature" } },
        at: { kind: "map", mapId: "world" },
      } as Command,
    ];
    for (const source of ["player", "ai", "engine"] as const) {
      for (const command of commands) {
        expect(decide(state, source, command)).toBe("allow");
      }
    }
  });

  test("setField: player needs override, engine may write, AI is allow-listed outside combat", () => {
    const state = base();
    const hp: Command = { kind: "setField", id: "ent_bystander", path: "fields.hp.current", value: 4 };
    const gold: Command = { kind: "setField", id: "ent_bystander", path: "gold", value: 3 };
    const fieldsGold: Command = { kind: "setField", id: "ent_bystander", path: "fields.inventory.rations", value: 1 };
    expect(decide(state, "player", hp)).toBe("requireOverride");
    expect(decide(state, "engine", hp)).toBe("allow");
    expect(decide(state, "ai", hp)).toEqual({ deny: "useEngineAction" });
    expect(decide(state, "ai", gold)).toBe("allow");
    expect(decide(state, "ai", fieldsGold)).toBe("allow");
    expect(decide(fighting(state), "ai", gold)).toEqual({ deny: "useEngineAction" });
  });

  test("AI cannot write a pinned path, including during an encounter", () => {
    const state = fighting(base());
    const pinned: Command = { kind: "setField", id: "ent_pc", path: "hp.current", value: 1 };
    const notes: Command = { kind: "editNotes", id: "ent_pc", which: "gm", text: "secret" };
    const move: Command = { kind: "moveEntity", id: "ent_pc", to: { kind: "map", mapId: "world" } };
    expect(decide(state, "ai", pinned)).toEqual({ deny: "pinnedByPlayer" });
    expect(decide(state, "ai", notes)).toEqual({ deny: "pinnedByPlayer" });
    expect(decide(state, "player", notes)).toBe("allow");
    expect(decide(state, "engine", pinned)).toBe("allow");
    state.entities["ent_pc"] = pc("ent_pc", ["location"]);
    expect(decide(state, "ai", move)).toEqual({ deny: "pinnedByPlayer" });
  });

  test("AI cannot move or remove encounter participants; spawn stays narrative", () => {
    const state = fighting(base());
    const move: Command = { kind: "moveEntity", id: "ent_pc", to: { kind: "map", mapId: "world" } };
    const remove: Command = { kind: "removeEntity", id: "ent_pc" };
    const bystander: Command = { kind: "moveEntity", id: "ent_bystander", to: { kind: "map", mapId: "world" } };
    const spawn = {
      kind: "spawnEntity",
      from: { freeform: { name: "Rat", kind: "creature" } },
      at: { kind: "map", mapId: "world" },
    } as Command;
    expect(decide(state, "ai", move)).toEqual({ deny: "useEngineAction" });
    expect(decide(state, "ai", remove)).toEqual({ deny: "useEngineAction" });
    expect(decide(state, "ai", bystander)).toBe("allow");
    expect(decide(state, "ai", spawn)).toBe("allow");
    expect(decide(state, "player", move)).toBe("allow");
    expect(decide(state, "engine", remove)).toBe("allow");
  });

  test("override, pin, unpin, undo, rewind, and killEntity are player-only", () => {
    const state = base();
    const commands: Command[] = [
      { kind: "override", inner: { kind: "say", speaker: "gm", text: "no" } },
      { kind: "pin", id: "ent_pc", path: "fields.ac" },
      { kind: "unpin", id: "ent_pc", path: "fields.hp.current" },
      { kind: "undo" },
      { kind: "rewind", toSeq: 0 },
      { kind: "killEntity", id: "ent_pc" },
    ];
    for (const command of commands) {
      expect(decide(state, "player", command)).toBe("allow");
      expect(decide(state, "ai", command)).toEqual({ deny: "requiresOverride" });
      expect(decide(state, "engine", command)).toEqual({ deny: "requiresOverride" });
    }
  });
});

import { describe, expect, test } from "bun:test";
import { applyDamage, execute } from "./execute.ts";
import { hasAttribute } from "./location.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, WorldState } from "./types.ts";

function env(command: unknown, cmdId = "c1", extra: Partial<CommandEnvelope> = {}): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "gm" },
    visibility: "all",
    command: command as Command,
    ...extra,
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

function ai(command: unknown, cmdId = "ai1"): CommandEnvelope {
  return {
    cmdId,
    source: "ai",
    actor: { kind: "ai", role: "assistant" },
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

function pc(id: string, hp = 10, kind: "pc" | "creature" = "pc"): Entity {
  return {
    id,
    name: id,
    kind,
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
      strikes: [],
      effects: [],
    },
  };
}

function withEntities(entities: Record<string, Entity>, extra: Partial<WorldState> = {}): WorldState {
  return { ...initialWorldState("camp", "Test"), entities, ...extra };
}

describe("authority", () => {
  test("override fires no events beyond its own: creature HP 0 stays alive; PC HP 0 has no dying", () => {
    const state = withEntities({
      ent_pc: pc("ent_pc", 10),
      ent_wolf: pc("ent_wolf", 8, "creature"),
    });
    const creature = must(
      execute(
        state,
        env({ kind: "override", inner: { kind: "setField", id: "ent_wolf", path: "fields.hp.current", value: 0 } }, "c0"),
      ),
    );
    expect(creature.events).toHaveLength(1);
    expect(creature.events[0]?.authority).toBe("override");
    const wolf = creature.state.entities["ent_wolf"];
    expect(wolf && hasAttribute(wolf, "dead")).toBe(false);
    expect(wolf?.kind === "creature" && wolf.fields.hp.current).toBe(0);

    const hero = must(
      execute(
        state,
        env({ kind: "override", inner: { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 0 } }, "p0"),
      ),
    );
    expect(hero.events).toHaveLength(1);
    const pcEnt = hero.state.entities["ent_pc"];
    expect(pcEnt && hasAttribute(pcEnt, "dying")).toBe(false);
    expect(pcEnt && hasAttribute(pcEnt, "unconscious")).toBe(false);
  });

  test("removing dead from a 0-HP creature by override sticks across later commands", () => {
    let state = withEntities({ ent_wolf: pc("ent_wolf", 0, "creature") });
    state = must(execute(state, env({ kind: "killEntity", id: "ent_wolf" }, "k"))).state;
    expect(hasAttribute(state.entities["ent_wolf"]!, "dead")).toBe(true);
    state = must(
      execute(state, env({ kind: "override", inner: { kind: "setField", id: "ent_wolf", path: "fields.attributes", value: {} } }, "rez")),
    ).state;
    expect(hasAttribute(state.entities["ent_wolf"]!, "dead")).toBe(false);
    for (let i = 0; i < 5; i += 1) {
      state = must(execute(state, env({ kind: "say", speaker: "gm", text: `later ${i}` }, `s${i}`))).state;
      expect(hasAttribute(state.entities["ent_wolf"]!, "dead")).toBe(false);
      expect(state.entities["ent_wolf"]?.kind === "creature" && state.entities["ent_wolf"].fields.hp.current).toBe(0);
    }
  });

  test("override that breaks hp.current < 0 is rejected", () => {
    const state = withEntities({ ent_pc: pc("ent_pc") });
    const result = execute(
      state,
      env({ kind: "override", inner: { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: -1 } }, "neg"),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invariant");
    }
  });

  test("AI override and pin:true are not permitted", () => {
    const state = withEntities({ ent_wolf: pc("ent_wolf", 8, "creature") });
    for (const [command, id] of [
      [{ kind: "override", inner: { kind: "setField", id: "ent_wolf", path: "fields.hp.current", value: 0 } }, "aio"],
      [{ kind: "override", pin: true, inner: { kind: "setField", id: "ent_wolf", path: "fields.hp.current", value: 1 } }, "aipin"],
    ] as const) {
      const result = execute(state, ai(command, id));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("notPermitted");
        expect(result.denial?.command.type).toBe("denial");
      }
      expect(state.entities["ent_wolf"]?.kind === "creature" && state.entities["ent_wolf"].fields.hp.current).toBe(8);
    }
  });

  test("AI pin, unpin, killEntity, undo, rewind are denied", () => {
    const state = withEntities({ ent_pc: pc("ent_pc") });
    for (const [command, id] of [
      [{ kind: "pin", id: "ent_pc", path: "fields.hp" }, "p"],
      [{ kind: "unpin", id: "ent_pc", path: "fields.hp" }, "u"],
      [{ kind: "killEntity", id: "ent_pc" }, "k"],
      [{ kind: "undo" }, "un"],
      [{ kind: "rewind", toSeq: 0 }, "rw"],
    ] as const) {
      const result = execute(state, ai(command, id));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("notPermitted");
      }
    }
  });

  test("direct write to a pinned path is rejected pinnedByPlayer for GM moveEntity/editNotes and engine setField", () => {
    let state = withEntities({ ent_pc: pc("ent_pc") });
    state = must(execute(state, env({ kind: "pin", id: "ent_pc", path: "location" }, "pl"))).state;
    state = must(execute(state, env({ kind: "pin", id: "ent_pc", path: "notes.public" }, "pn"))).state;
    state = must(execute(state, env({ kind: "pin", id: "ent_pc", path: "fields.hp" }, "ph"))).state;
    const move = execute(
      state,
      env({ kind: "moveEntity", id: "ent_pc", to: { kind: "map", mapId: "world" } }, "mv"),
    );
    expect(move.ok).toBe(false);
    if (!move.ok) {
      expect(move.reason).toBe("pinnedByPlayer");
    }
    const notes = execute(state, env({ kind: "editNotes", id: "ent_pc", which: "public", text: "hi" }, "nt"));
    expect(notes.ok).toBe(false);
    if (!notes.ok) {
      expect(notes.reason).toBe("pinnedByPlayer");
    }
    const field = execute(state, engine({ kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 1 }, "sf"));
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.reason).toBe("pinnedByPlayer");
    }
    const aiField = execute(state, ai({ kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 1 }, "aisf"));
    expect(aiField.ok).toBe(false);
    if (!aiField.ok) {
      expect(aiField.reason).toBe("notPermitted");
    }
  });

  test("engine write to pinned fields.attributes is skipped with a note; kill still emits", () => {
    let state = withEntities({ ent_wolf: pc("ent_wolf", 6, "creature") });
    state = must(execute(state, env({ kind: "pin", id: "ent_wolf", path: "fields.attributes" }, "pe"))).state;
    const killed = must(execute(state, env({ kind: "killEntity", id: "ent_wolf" }, "k")));
    expect(killed.events.length).toBeGreaterThanOrEqual(1);
    const skipped = killed.events.find((event) => {
      const payload = event.command.payload as { skipped?: { reason: string; note: string }[] };
      return payload.skipped?.[0]?.reason === "pinned";
    });
    expect(skipped).toBeDefined();
    expect(hasAttribute(killed.state.entities["ent_wolf"]!, "dead")).toBe(false);
  });

  test("kill skipped by a pinned fields.attributes leaves the creature in initiative", () => {
    const encounter = {
      mapId: "world",
      round: 1,
      order: ["ent_pc", "ent_wolf"],
      turnIndex: 0,
    };
    let state = withEntities({ ent_pc: pc("ent_pc", 10), ent_wolf: pc("ent_wolf", 6, "creature") }, { encounter });
    const live = must(execute(state, env({ kind: "killEntity", id: "ent_wolf" }, "k0")));
    expect(live.state.encounter).toBeNull();
    state = must(execute(state, env({ kind: "pin", id: "ent_wolf", path: "fields.attributes" }, "pe"))).state;
    const killed = must(execute(state, env({ kind: "killEntity", id: "ent_wolf" }, "k")));
    expect(hasAttribute(killed.state.entities["ent_wolf"]!, "dead")).toBe(false);
    expect(killed.state.encounter?.order).toEqual(["ent_pc", "ent_wolf"]);
  });

  test("applyDamage on pinned hp notes the skip and does not kill", () => {
    let state = withEntities({ ent_wolf: pc("ent_wolf", 6, "creature") });
    state = must(execute(state, env({ kind: "pin", id: "ent_wolf", path: "fields.hp" }, "ph"))).state;
    const result = must(applyDamage(state, "ent_wolf", { amount: 8 }));
    const skipped = result.events.find((event) => {
      const payload = event.command.payload as { skipped?: { note: string }[] };
      return payload.skipped?.some((item) => item.note.includes("pinned"));
    });
    expect(skipped).toBeDefined();
    expect(hasAttribute(result.state.entities["ent_wolf"]!, "dead")).toBe(false);
    expect(result.state.entities["ent_wolf"]?.kind === "creature" && result.state.entities["ent_wolf"].fields.hp.current).toBe(6);
  });
});

import { describe, expect, test } from "bun:test";
import { applyDamage, execute } from "../execute.ts";
import { effectValue, hasEffect } from "../location.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, Entity, WorldState } from "../types.ts";
import { instantiateCondition } from "./conditions.ts";

function env(command: unknown, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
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

function creature(id: string, kind: "pc" | "creature", hp: number): Entity {
  return {
    id,
    name: id,
    kind,
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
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
      effects: [],
    },
  };
}

describe("consequences", () => {
  test("damage-to-zero-creature-dies", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_wolf"] = creature("ent_wolf", "creature", 8);
    const result = must(applyDamage(state, "ent_wolf", { amount: 8 }));
    expect(hasEffect(result.state.entities["ent_wolf"]!, "dead")).toBe(true);
    const died = result.events.find((event) => event.command.type === "died");
    expect(died?.source).toBe("engine");
    expect(died?.actor).toEqual({ kind: "engine" });
    expect(died?.authority).toBe("engine");
    expect(died?.causedBy).toBe(result.events[0]?.seq);
    expect(died?.command.cmdId).toContain(":c");
  });

  test("nonlethal-knocks-out", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_wolf"] = creature("ent_wolf", "creature", 8);
    const result = must(applyDamage(state, "ent_wolf", { amount: 8, nonlethal: true }));
    expect(hasEffect(result.state.entities["ent_wolf"]!, "dead")).toBe(false);
    expect(hasEffect(result.state.entities["ent_wolf"]!, "unconscious")).toBe(true);
  });

  test("pc-dying-1-crit-dying-2 and wounded adds", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_pc"] = creature("ent_pc", "pc", 10);
    const first = must(applyDamage(state, "ent_pc", { amount: 10 }));
    expect(effectValue(first.state.entities["ent_pc"]!, "dying")).toBe(1);
    expect(hasEffect(first.state.entities["ent_pc"]!, "unconscious")).toBe(true);

    const wounded = initialWorldState("camp", "Test");
    const pc = creature("ent_pc", "pc", 10);
    if (pc.kind === "pc") {
      pc.fields.effects = [instantiateCondition("eff_w", "wounded", 1)];
    }
    wounded.entities["ent_pc"] = pc;
    const withWounded = must(applyDamage(wounded, "ent_pc", { amount: 10, crit: true }));
    expect(effectValue(withWounded.state.entities["ent_pc"]!, "dying")).toBe(3);
  });

  test("dying-4-dead and doomed lowers the threshold", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_pc"] = creature("ent_pc", "pc", 10);
    const result = must(
      execute(state, env({ kind: "addEffect", target: "ent_pc", effect: { slug: "dying", value: 4 } }, "d4")),
    );
    expect(hasEffect(result.state.entities["ent_pc"]!, "dead")).toBe(true);
    expect(result.events.some((event) => event.command.type === "died" && event.causedBy === result.events[0]?.seq)).toBe(
      true,
    );

    const doomed = initialWorldState("camp", "Test");
    const pc = creature("ent_pc", "pc", 10);
    if (pc.kind === "pc") {
      pc.fields.effects = [instantiateCondition("eff_doomed", "doomed", 1)];
    }
    doomed.entities["ent_pc"] = pc;
    const killed = must(
      execute(doomed, env({ kind: "addEffect", target: "ent_pc", effect: { slug: "dying", value: 3 } }, "d3")),
    );
    expect(hasEffect(killed.state.entities["ent_pc"]!, "dead")).toBe(true);
  });

  test("kill-removes-from-initiative", () => {
    const state: WorldState = {
      ...initialWorldState("camp", "Test"),
      entities: {
        ent_pc: creature("ent_pc", "pc", 10),
        ent_wolf: creature("ent_wolf", "creature", 6),
      },
      encounter: {
        mapId: "world",
        round: 1,
        order: ["ent_pc", "ent_wolf"],
        turnIndex: 1,
        turn: { actionsLeft: 3, reactionAvailable: {}, attacksThisTurn: 0 },
      },
    };
    const result = must(execute(state, env({ kind: "killEntity", id: "ent_wolf" }, "k")));
    expect(hasEffect(result.state.entities["ent_wolf"]!, "dead")).toBe(true);
    expect(result.state.encounter?.order).toEqual(["ent_pc"]);
    expect(result.state.encounter?.turnIndex).toBe(0);
    const follow = result.events.find((event) => event.causedBy === result.events[0]?.seq);
    expect(follow?.source).toBe("engine");
  });

  test("consequences carry causedBy root and source engine", () => {
    const state = initialWorldState("camp", "Test");
    state.entities["ent_wolf"] = creature("ent_wolf", "creature", 1);
    const result = must(applyDamage(state, "ent_wolf", { amount: 1 }));
    const root = result.events[0];
    const rest = result.events.slice(1);
    expect(rest.length).toBeGreaterThan(0);
    for (const event of rest) {
      expect(event.source).toBe("engine");
      expect(event.causedBy).toBe(root?.seq);
    }
  });
});

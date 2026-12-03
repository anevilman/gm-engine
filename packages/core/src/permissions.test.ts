import { describe, expect, test } from "bun:test";
import "./registry.generated.ts";
import { createEngineTrace } from "./trace.ts";
import { execute } from "./execute.ts";
import { PERMISSIONS, SCOPE_CHECKS, SCOPE_NAMES, overrideApplies, policy } from "./policy.ts";
import { getCommandRegistry } from "./registry.ts";
import { initialWorldState } from "./state.ts";
import type { CommandDef } from "./commands/command-def.ts";
import type { Actor, Command, CommandResult, Entity, PolicyDecision, WorldState } from "./types.ts";
import { COMMAND_KINDS } from "./types.ts";

const gm: Actor = { kind: "gm" };
const own: Actor = { kind: "player", pcId: "ent_pc" };
const other: Actor = { kind: "player", pcId: "ent_other" };
const ai: Actor = { kind: "ai", role: "assistant" };
const engine: Actor = { kind: "engine" };

function pc(id: string, pins: string[] = []): Entity {
  return {
    id,
    name: id,
    kind: "pc",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    controller: { kind: "player", playerId: id },
    pins,
    visibility: "all",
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
      strikes: [],
      effects: [],
    },
  };
}

function world(): WorldState {
  const state = initialWorldState("camp", "Test");
  state.entities["ent_pc"] = pc("ent_pc");
  state.entities["ent_other"] = pc("ent_other");
  state.encounter = { mapId: "world", round: 1, order: ["ent_pc", "ent_other"], turnIndex: 0 };
  state.pending = {
    queue: [],
    paused: {
      activityId: "act_x",
      stepId: "x",
      decision: {
        id: "d1",
        prompt: "?",
        context: {},
        allowed: ["heal"],
        decider: { kind: "controller", entity: "ent_pc" },
      },
    },
  };
  return state;
}

function sample(kind: Command["kind"]): Command {
  switch (kind) {
    case "say":
      return { kind, speaker: "ent_pc", text: "hi" };
    case "narrate":
      return { kind, text: "A door." };
    case "roll":
      return { kind, formula: "1d20" };
    case "rollCheck":
      return { kind, entity: "ent_pc", stat: "perception" };
    case "createMap":
      return { kind, parentMapId: "world", name: "Town", mapKind: "settlement" };
    case "editMap":
      return { kind, mapId: "world", patch: [{ op: "set", path: ["name"], value: "World" }] };
    case "moveMap":
      return { kind, mapId: "world", newParent: "world" };
    case "setWorldMap":
      return { kind, mapId: "world" };
    case "spawnEntity":
      return { kind, from: { freeform: { name: "Ada", kind: "npc" } }, at: { kind: "map", mapId: "world" } } as Command;
    case "removeEntity":
      return { kind, id: "ent_other" };
    case "moveEntity":
      return { kind, id: "ent_other", to: { kind: "map", mapId: "world" } };
    case "editNotes":
      return { kind, id: "ent_other", which: "public", text: "hi" };
    case "setField":
      return { kind, id: "ent_other", path: "fields.ac", value: 12 };
    case "killEntity":
      return { kind, id: "ent_other" };
    case "addEffect":
      return { kind, target: "ent_other", effect: { slug: "marked", value: 1 } };
    case "removeEffect":
      return { kind, target: "ent_other", effectId: "eff_1" };
    case "startActivity":
      return { kind, activity: "strike", actor: "ent_pc", targets: ["ent_other"] };
    case "damage":
      return { kind, target: "ent_other", amount: 1, type: "fire" };
    case "heal":
      return { kind, target: "ent_other", amount: 1 };
    case "resolveDecision":
      return { kind, answer: { optionId: "use" } };
    case "cancelAction":
      return { kind };
    case "override":
      return { kind, inner: { kind: "setField", id: "ent_other", path: "fields.ac", value: 12 } };
    case "pin":
      return { kind, id: "ent_other", path: "fields.ac" };
    case "unpin":
      return { kind, id: "ent_other", path: "fields.ac" };
    case "reveal":
      return { kind, id: "ent_other" };
    case "undo":
      return { kind };
    case "rewind":
      return { kind, toSeq: 0 };
    case "startEncounter":
      return { kind, mapId: "world", participants: ["ent_pc"] };
    case "endEncounter":
      return { kind };
    case "propose":
      return { kind, items: [{ kind: "say", speaker: "ent_pc", text: "hi" }], rationale: "voice", basisSeq: 0 };
    case "assistantNote":
      return { kind, text: "note" };
    case "runGenerator":
      return { kind, generatorId: "fixture.pocket" };
    case "createWorld":
      return { kind, generatorId: "world.classic-fantasy", seed: "seed" };
    case "linkWorld":
      return { kind };
    case "addLink":
      return { kind, sourceId: "ent_other", type: "home", targetId: "world", reason: "lives here" };
    case "flagLink":
      return { kind, id: "ent_other", flag: "noCandidate", reason: "none" };
    case "detailItem":
      return { kind, id: "world" };
    case "fillDetails":
      return { kind, id: "ent_other", reason: "detail pass" };
    case "addFeature":
      return { kind, id: "ent_other", name: "eye_color", value: "grey" };
    case "editFeature":
      return { kind, id: "ent_other", featureId: "fea_1", value: "green" };
    case "removeFeature":
      return { kind, id: "ent_other", featureId: "fea_1" };
    case "pinFeature":
      return { kind, id: "ent_other", featureId: "fea_1" };
    case "rerollHost":
      return { kind, id: "ent_other" };
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

function fromTable(state: WorldState, actor: Actor, command: Command): PolicyDecision {
  const row = PERMISSIONS[command.kind];
  if (!(row.actors as readonly string[]).includes(actor.kind)) {
    return { deny: "notPermitted" };
  }
  for (const name of row.scopes) {
    const decision = SCOPE_CHECKS[name](state, actor, command);
    if (decision !== "allow") {
      return decision;
    }
  }
  return "allow";
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

describe("permissions table", () => {
  test("every registered command has one row, and every row is a command", () => {
    const registered = [...getCommandRegistry<CommandDef>().keys()];
    expect(new Set(registered)).toEqual(new Set(COMMAND_KINDS));
    expect(Object.keys(PERMISSIONS).sort()).toEqual([...COMMAND_KINDS].sort());
    for (const kind of COMMAND_KINDS) {
      expect(PERMISSIONS[kind]).toBeDefined();
    }
  });

  test("the AI may only propose and assistantNote; players cannot the GM list", () => {
    for (const kind of COMMAND_KINDS) {
      const actors = PERMISSIONS[kind].actors as readonly string[];
      if (kind === "propose" || kind === "assistantNote") {
        expect(actors).toEqual(["ai"]);
      } else {
        expect(actors).not.toContain("ai");
      }
    }
    for (const kind of ["undo", "rewind", "override", "setField", "pin", "unpin", "reveal", "killEntity", "cancelAction"] as const) {
      expect(PERMISSIONS[kind].actors).not.toContain("player");
    }
    expect(PERMISSIONS.say.actors).toContain("player");
    expect(PERMISSIONS.say.actors as readonly string[]).not.toContain("engine");
    expect(PERMISSIONS.startActivity.scopes).toEqual(["ownsTarget", "isOwnTurn"]);
    expect([...(COMMAND_KINDS as readonly string[])]).not.toContain("upgradeTemplate");
    for (const row of Object.values(PERMISSIONS)) {
      expect(typeof row.overrideApplies).toBe("boolean");
      expect(row.actors as readonly string[]).not.toContain("engine");
    }
    expect(overrideApplies("say")).toBe(false);
    expect(overrideApplies("narrate")).toBe(false);
    expect(overrideApplies("roll")).toBe(false);
    expect(overrideApplies("rollCheck")).toBe(false);
    expect(overrideApplies("startActivity")).toBe(false);
    expect(overrideApplies("damage")).toBe(false);
    expect(overrideApplies("resolveDecision")).toBe(false);
    expect(overrideApplies("cancelAction")).toBe(false);
    expect(overrideApplies("setField")).toBe(true);
    expect(overrideApplies("heal")).toBe(true);
    expect(PERMISSIONS.setField.scopes).toContain("gmRequiresOverride");
  });

  test("visibility is not a permission row", () => {
    expect(SCOPE_NAMES).toContain("revealedOnly");
    for (const row of Object.values(PERMISSIONS)) {
      expect(row.scopes as readonly string[]).not.toContain("revealedOnly");
    }
  });

  test("every command type x gm, owning player, other player, and ai matches the table", () => {
    const state = world();
    const actors = [gm, own, other, ai];
    for (const kind of COMMAND_KINDS) {
      const command = sample(kind);
      for (const actor of actors) {
        expect(policy(state, actor.kind === "ai" ? "ai" : "player", actor, command)).toEqual(fromTable(state, actor, command));
      }
    }
  });

  test("an engine actor bypasses the permissions table", () => {
    const state = world();
    const kill = sample("killEntity");
    expect(policy(state, "player", own, kill)).toEqual({ deny: "notPermitted" });
    expect(policy(state, "engine", engine, kill)).toBe("allow");
    const sayOther: Command = { kind: "say", speaker: "ent_other", text: "hi" };
    expect(policy(state, "player", own, sayOther)).toEqual({ deny: "notPermitted" });
    expect(policy(state, "engine", engine, sayOther)).toBe("allow");
    const pinned = world();
    pinned.entities["ent_pc"] = pc("ent_pc", ["fields.hp"]);
    const field: Command = { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 1 };
    expect(policy(pinned, "player", gm, field)).toBe("requireOverride");
    expect(policy(pinned, "engine", engine, field)).toBe("allow");
  });

  test("named scope checks", () => {
    const state = world();
    const say = sample("say");
    expect(SCOPE_CHECKS.ownsTarget(state, own, say)).toBe("allow");
    expect(SCOPE_CHECKS.ownsTarget(state, other, say)).toEqual({ deny: "notPermitted" });
    expect(SCOPE_CHECKS.ownsTarget(state, gm, { kind: "say", speaker: "gm", text: "hi" })).toBe("allow");

    const hidden = world();
    hidden.entities["ent_pc"] = { ...hidden.entities["ent_pc"]!, visibility: "gm" };
    expect(SCOPE_CHECKS.revealedOnly(hidden, own, say)).toEqual({ deny: "notPermitted" });
    expect(SCOPE_CHECKS.revealedOnly(state, own, say)).toBe("allow");
    expect(SCOPE_CHECKS.revealedOnly(hidden, gm, say)).toBe("allow");

    const off = world();
    off.encounter = { mapId: "world", round: 1, order: ["ent_pc", "ent_other"], turnIndex: 1 };
    const strike = sample("startActivity");
    expect(SCOPE_CHECKS.isOwnTurn(state, own, strike)).toBe("allow");
    expect(SCOPE_CHECKS.isOwnTurn(off, own, strike)).toEqual({ deny: "notYourTurn" });
    expect(SCOPE_CHECKS.isOwnTurn(off, gm, strike)).toBe("allow");
    expect(SCOPE_CHECKS.isOwnTurn(off, own, { kind: "startActivity", activity: "start-turn", actor: "ent_pc", targets: [] })).toEqual({
      deny: "notYourTurn",
    });

    const pinned = world();
    pinned.entities["ent_pc"] = pc("ent_pc", ["fields.hp", "location", "notes.public"]);
    const field: Command = { kind: "setField", id: "ent_pc", path: "fields.hp.current", value: 1 };
    expect(SCOPE_CHECKS.notPinned(pinned, engine, field)).toEqual({ deny: "pinnedByPlayer" });
    expect(SCOPE_CHECKS.gmRequiresOverride(pinned, gm, field)).toBe("requireOverride");
    expect(policy(pinned, "player", gm, field)).toBe("requireOverride");
    expect(policy(pinned, "player", own, field)).toEqual({ deny: "notPermitted" });

    const idle = initialWorldState("camp", "Test");
    expect(policy(idle, "player", gm, { kind: "resolveDecision", answer: { optionId: "use" } })).toEqual({ deny: "noPendingAction" });
    expect(policy(idle, "player", gm, { kind: "cancelAction" })).toEqual({ deny: "noPendingAction" });
    expect(SCOPE_CHECKS.ownsDecision(state, own, sample("resolveDecision"))).toBe("allow");
    expect(SCOPE_CHECKS.ownsDecision(state, other, sample("resolveDecision"))).toEqual({ deny: "notPermitted" });
    expect(policy(state, "player", gm, sample("resolveDecision"))).toBe("allow");
  });

  test("a player is rejected on undo, override, and pin, and the denial is logged", () => {
    const state = world();
    const trace = createEngineTrace();
    for (const [command, id] of [
      [{ kind: "undo" }, "u"],
      [{ kind: "override", inner: { kind: "setField", id: "ent_pc", path: "fields.ac", value: 1 } }, "o"],
      [{ kind: "pin", id: "ent_pc", path: "fields.ac" }, "p"],
    ] as const) {
      const collector = createEngineTrace();
      const result = execute(
        state,
        { cmdId: id, source: "player", actor: own, visibility: "all", command },
        { trace: collector.trace },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("notPermitted");
        expect(result.denial?.command.type).toBe("denial");
        expect(result.denial?.patches).toEqual([]);
        expect(result.denial?.actor).toEqual(own);
        const payload = result.denial?.command.payload as { command?: string; reason?: string };
        expect(payload.command).toBe(command.kind);
        expect(payload.reason).toBe("notPermitted");
      }
      expect(collector.entries.some((entry) => entry.kind === "denial" && entry.command === command.kind && entry.actor === "player:ent_pc")).toBe(
        true,
      );
      expect(state.version).toBe(0);
    }
    expect(trace.entries).toEqual([]);
  });

  test("an accepted proposal runs as the GM with causedBy the proposal seq", () => {
    const state = initialWorldState("camp", "Test");
    const proposed = must(
      execute(state, {
        cmdId: "p1",
        source: "ai",
        actor: ai,
        visibility: "gm",
        command: { kind: "propose", items: [{ kind: "say", speaker: "gm", text: "hi" }], rationale: "voice", basisSeq: 0 },
      }),
    );
    const seq = proposed.events[0]?.seq;
    expect(proposed.events[0]?.command.type).toBe("propose");
    const said = must(
      execute(proposed.state, {
        cmdId: "s1",
        source: "player",
        actor: gm,
        visibility: "all",
        causedBy: seq,
        command: { kind: "say", speaker: "gm", text: "accepted" },
      }),
    );
    expect(said.events[0]?.actor).toEqual({ kind: "gm" });
    expect(said.events[0]?.authority).toBe("gm");
    expect(said.events[0]?.causedBy).toBe(seq);
  });
});

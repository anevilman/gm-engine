import { describe, expect, test } from "bun:test";
import { canonicalJson } from "./canonical.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, GameEvent, WorldState } from "./types.ts";

function env(command: Command, cmdId: string, actor: CommandEnvelope["actor"] = { kind: "engine" }): CommandEnvelope {
  return {
    cmdId,
    source: actor.kind === "engine" ? "engine" : actor.kind === "ai" ? "ai" : "player",
    actor,
    visibility: "gm",
    command,
  };
}

function must(state: WorldState, command: Command, cmdId: string): { state: WorldState; events: GameEvent[] } {
  const result = execute(state, env(command, cmdId));
  if (!result.ok) {
    throw new Error(result.detail);
  }
  return { state: result.state, events: result.events };
}

describe("detail commands", () => {
  test("fillDetails writes narrative fields, rejects stats, contradictions, and collisions, and folds", () => {
    let state = initialWorldState("camp", "Lands");
    const events: GameEvent[] = [];
    const made = must(
      state,
      { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "region", prompt: "hills", description: "Stone walls." },
      "reg",
    );
    state = made.state;
    events.push(...made.events);
    state = {
      ...state,
      maps: { ...state.maps, map_reg: { ...state.maps["map_reg"]!, name: "" } },
    };

    const filled = must(
      state,
      { kind: "fillDetails", id: "map_reg", name: "Riverlands", description: "Stone walls. Moss grows.", reason: "detail pass", model: "fake", attempt: 1 },
      "fill",
    );
    state = filled.state;
    events.push(...filled.events);
    expect(state.maps["map_reg"]?.name).toBe("Riverlands");
    expect(state.maps["map_reg"]?.description).toBe("Stone walls. Moss grows.");
    expect(state.maps["map_reg"]?.nameFromGm).toBeUndefined();
    expect(state.maps["map_reg"]?.detailReview).toEqual({ reason: "detail pass", model: "fake", attempt: 1 });

    const stats = execute(state, env({ kind: "fillDetails", id: "map_reg", description: "Stone walls. HP 12.", reason: "bad" }, "bad"));
    expect(stats.ok).toBe(false);
    if (!stats.ok) {
      expect(stats.detail).toContain("HP 12");
    }
    const rewrite = execute(state, env({ kind: "fillDetails", id: "map_reg", description: "Brick shed.", reason: "bad" }, "rewrite"));
    expect(rewrite.ok).toBe(false);
    if (!rewrite.ok) {
      expect(rewrite.detail).toContain("contradicts");
    }

    const other = must(state, { kind: "createMap", parentMapId: "world", name: "Riverlands", mapKind: "site" }, "dup");
    state = other.state;
    events.push(...other.events);
    state = {
      ...state,
      maps: { ...state.maps, map_dup: { ...state.maps["map_dup"]!, name: "" } },
    };
    const collided = execute(
      state,
      env({ kind: "fillDetails", id: "map_dup", name: "riverlands", description: "A copy.", reason: "bad" }, "col"),
    );
    expect(collided.ok).toBe(false);
    if (!collided.ok) {
      expect(collided.detail).toContain("collides");
    }

    const named = must(state, { kind: "editMap", mapId: "map_dup", patch: [{ op: "set", path: ["name"], value: "Pinned" }] }, "pinname");
    state = named.state;
    events.push(...named.events);
    const kept = must(
      state,
      { kind: "fillDetails", id: "map_dup", name: "Other", description: "A shed.", reason: "skipped GM name" },
      "keep",
    );
    state = kept.state;
    events.push(...kept.events);
    expect(state.maps["map_dup"]?.name).toBe("Pinned");
    expect(state.maps["map_dup"]?.description).toBe("A shed.");
    expect(state.maps["map_dup"]?.detailReview?.skipped).toEqual(["name"]);

    const described = must(
      state,
      { kind: "editMap", mapId: "map_dup", patch: [{ op: "set", path: ["description"], value: "GM wrote this." }] },
      "pindesc",
    );
    state = described.state;
    events.push(...described.events);
    expect(state.maps["map_dup"]?.descriptionFromGm).toBe(true);
    const locked = must(
      state,
      { kind: "fillDetails", id: "map_dup", description: "GM wrote this. Extra.", reason: "skipped GM description" },
      "lock",
    );
    state = locked.state;
    events.push(...locked.events);
    expect(state.maps["map_dup"]?.description).toBe("GM wrote this.");
    expect(state.maps["map_dup"]?.detailReview?.skipped).toContain("description");

    const started = must(state, { kind: "detailWorld" }, "go");
    expect(started.events[0]?.patches).toEqual([]);
    events.push(...started.events);
    state = started.state;
    expect(canonicalJson(fold(initialWorldState("camp", "Lands"), events))).toBe(canonicalJson(state));

    const player = execute(state, env({ kind: "fillDetails", id: "map_reg", description: "Nope.", reason: "no" }, "pl", { kind: "player", pcId: "ent_pc" }));
    expect(player.ok).toBe(false);
    const ai = execute(state, env({ kind: "detailWorld" }, "ai", { kind: "ai", role: "assistant" }));
    expect(ai.ok).toBe(false);
  });

  test("a pinned entity field is not overwritten", () => {
    let state = initialWorldState("camp", "Lands");
    const spawned = must(
      state,
      {
        kind: "spawnEntity",
        from: { freeform: { name: "Keeper", kind: "feature" } as never },
        at: { kind: "map", mapId: "world" },
        prompt: "watches the gate",
        description: "Old text.",
      },
      "npc",
    );
    state = spawned.state;
    state = must(state, { kind: "pin", id: "ent_npc", path: "description" }, "pin").state;
    state = must(state, { kind: "pin", id: "ent_npc", path: "name" }, "pin2").state;
    const filled = must(
      state,
      { kind: "fillDetails", id: "ent_npc", name: "Other", description: "Old text. More.", reason: "skipped pinned name, pinned description" },
      "fill",
    );
    expect(filled.state.entities["ent_npc"]?.name).toBe("Keeper");
    expect(filled.state.entities["ent_npc"]?.description).toBe("Old text.");
    expect(filled.state.entities["ent_npc"]?.detailReview?.skipped).toEqual(["name", "description"]);
  });
});

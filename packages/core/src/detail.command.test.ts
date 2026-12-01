import { describe, expect, test } from "bun:test";
import { canonicalJson } from "./canonical.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { rejectedDetailName } from "./narrative.ts";
import { PERMISSIONS, policy } from "./policy.ts";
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
  test("fillDetails writes narrative fields, rejects stats and collisions, and folds", () => {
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
    const rewrite = execute(state, env({ kind: "fillDetails", id: "map_reg", description: "Brick shed.", reason: "detail pass" }, "rewrite"));
    expect(rewrite.ok).toBe(true);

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

    const started = must(state, { kind: "detailItem", id: "map_reg" }, "go");
    expect(started.events[0]?.patches).toEqual([]);
    expect(started.events[0]?.command.type).toBe("detailItem");
    events.push(...started.events);
    state = started.state;
    expect(canonicalJson(fold(initialWorldState("camp", "Lands"), events))).toBe(canonicalJson(state));

    const player = execute(state, env({ kind: "fillDetails", id: "map_reg", description: "Nope.", reason: "no" }, "pl", { kind: "player", pcId: "ent_pc" }));
    expect(player.ok).toBe(false);
    const ai = execute(state, env({ kind: "detailItem", id: "map_reg" }, "ai", { kind: "ai", role: "assistant" }));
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

  test("detailItem and fillDetails are GM-only in the permissions table", () => {
    const state = initialWorldState("camp", "Lands");
    expect(PERMISSIONS.detailItem.actors).toEqual(["gm"]);
    expect(PERMISSIONS.fillDetails.actors).toEqual(["gm"]);
    const detail: Command = { kind: "detailItem", id: "world" };
    const fill: Command = { kind: "fillDetails", id: "world", reason: "detail pass" };
    const player = { kind: "player", pcId: "ent_pc" } as const;
    const ai = { kind: "ai", role: "assistant" } as const;
    const gm = { kind: "gm" } as const;
    expect(policy(state, "player", gm, detail)).toBe("allow");
    expect(policy(state, "player", gm, fill)).toBe("allow");
    expect(policy(state, "player", player, detail)).toEqual({ deny: "notPermitted" });
    expect(policy(state, "player", player, fill)).toEqual({ deny: "notPermitted" });
    expect(policy(state, "ai", ai, detail)).toEqual({ deny: "notPermitted" });
    expect(policy(state, "ai", ai, fill)).toEqual({ deny: "notPermitted" });

    const started = execute(state, env(detail, "go", gm));
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.events).toHaveLength(1);
      expect(started.events[0]?.command.type).toBe("detailItem");
      expect(started.events[0]?.command.payload).toEqual(detail);
      expect(started.events[0]?.patches).toEqual([]);
      expect(started.state.maps["world"]?.description).toBe(state.maps["world"]?.description);
    }
    expect(execute(state, env(detail, "pl", player)).ok).toBe(false);
    expect(execute(state, env(detail, "ai", ai)).ok).toBe(false);
    expect(execute(state, env(fill, "plf", player)).ok).toBe(false);
    expect(execute(state, env(fill, "aif", ai)).ok).toBe(false);
  });

  test("fillDetails rejects id patterns, keeps substring names, and records causedBy", () => {
    let state = initialWorldState("camp", "Lands");
    expect(state.maps["world"]?.id).toBe("world");
    expect(rejectedDetailName(state, "Underworld")).toBe(false);
    expect(rejectedDetailName(state, "Worldspire")).toBe(false);
    expect(rejectedDetailName(state, "premap_stone")).toBe(false);
    expect(rejectedDetailName(state, "Entertainment")).toBe(false);
    expect(rejectedDetailName(state, "world")).toBe(true);
    expect(rejectedDetailName(state, " World ")).toBe(true);
    expect(rejectedDetailName(state, "WORLD")).toBe(true);
    expect(rejectedDetailName(state, "map_cellar")).toBe(true);
    expect(rejectedDetailName(state, "MAP_cellar")).toBe(true);
    expect(rejectedDetailName(state, "the ent_keeper")).toBe(true);
    expect(rejectedDetailName(state, "ENT_keeper")).toBe(true);
    expect(rejectedDetailName(state, "   ")).toBe(true);

    const made = must(state, { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "below" }, "site");
    state = made.state;
    state = { ...state, maps: { ...state.maps, map_site: { ...state.maps["map_site"]!, name: "" } } };

    const idLike = execute(state, env({ kind: "fillDetails", id: "map_site", name: "map_cellar", description: "A cellar.", reason: "bad" }, "id"));
    expect(idLike.ok).toBe(false);
    if (!idLike.ok) {
      expect(idLike.detail).toContain("never an id");
    }
    const equalId = execute(state, env({ kind: "fillDetails", id: "map_site", name: "world", description: "A cellar.", reason: "bad" }, "eq"));
    expect(equalId.ok).toBe(false);
    if (!equalId.ok) {
      expect(equalId.detail).toContain("never an id");
    }
    expect(state.maps["map_site"]?.name).toBe("");

    const filled = execute(state, {
      cmdId: "fill",
      source: "engine",
      actor: { kind: "engine" },
      visibility: "gm",
      causedBy: 4,
      command: {
        kind: "fillDetails",
        id: "map_site",
        name: "Underworld",
        description: "Caverns under the hills.",
        reason: "detail pass",
        model: "fake",
        attempt: 1,
      },
    });
    expect(filled.ok).toBe(true);
    if (!filled.ok) {
      return;
    }
    expect(filled.events[0]?.causedBy).toBe(4);
    expect(filled.events[0]?.command.payload).toMatchObject({
      kind: "fillDetails",
      name: "Underworld",
      description: "Caverns under the hills.",
      reason: "detail pass",
      model: "fake",
      attempt: 1,
    });
    const paths = filled.events[0]?.patches.map((patch) => patch.path) ?? [];
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(path[0]).toBe("maps");
      expect(path[1]).toBe("map_site");
      if (path.length > 2) {
        expect(["name", "description", "detailReview"]).toContain(String(path[2]));
      }
    }
    const before = state.maps["map_site"];
    const after = filled.state.maps["map_site"];
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    if (before && after) {
      const rest = (map: NonNullable<typeof before>) => ({ ...map, name: "", description: "", detailReview: undefined });
      expect(rest(after)).toEqual(rest(before));
      expect(after.name).toBe("Underworld");
      expect(after.description).toBe("Caverns under the hills.");
      expect(after.detailReview).toMatchObject({ reason: "detail pass", model: "fake", attempt: 1 });
    }
    expect(filled.state.maps["map_site"]?.nameFromGm).toBeUndefined();

    const spire = must(
      state,
      { kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a spire" },
      "spire",
    );
    const open = { ...spire.state, maps: { ...spire.state.maps, map_spire: { ...spire.state.maps["map_spire"]!, name: "" } } };
    const wrote = must(
      open,
      { kind: "fillDetails", id: "map_spire", name: "Worldspire", description: "A tall spire.", reason: "detail pass", model: "fake", attempt: 1 },
      "wspire",
    );
    expect(wrote.state.maps["map_spire"]?.name).toBe("Worldspire");

    const replaced = must(
      filled.state,
      { kind: "fillDetails", id: "map_site", name: "Underworld", description: "A second telling.", reason: "detail pass", model: "fake", attempt: 1 },
      "again",
    );
    expect(replaced.state.maps["map_site"]?.name).toBe("Underworld");
    expect(replaced.state.maps["map_site"]?.description).toBe("A second telling.");

    const tooLong = "a".repeat(801);
    const truncated = execute(
      filled.state,
      env({ kind: "fillDetails", id: "map_site", description: tooLong, reason: "bad" }, "long"),
    );
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.detail).toContain("800");
    }
    expect(filled.state.maps["map_site"]?.description).toBe("Caverns under the hills.");

    const stats = execute(
      filled.state,
      env({ kind: "fillDetails", id: "map_site", description: "Caverns. HP 12.", reason: "bad" }, "stats"),
    );
    expect(stats.ok).toBe(false);
    if (!stats.ok) {
      expect(stats.detail).toContain("HP 12");
    }
  });
});

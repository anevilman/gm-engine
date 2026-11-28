import { describe, expect, test } from "bun:test";
import { canonicalJson, normalizeState } from "./canonical.ts";
import { parseCommand } from "./commands/index.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { mapChildren } from "./map-tree.ts";
import { applyInverseHistory } from "./patch.ts";
import { initialWorldState, validateMapNode } from "./state.ts";
import type { Command, CommandEnvelope, CommandResult, GameEvent, WorldState } from "./types.ts";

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

function run(state: WorldState, command: unknown, cmdId: string): { state: WorldState; events: GameEvent[] } {
  const result = must(execute(state, env(command, cmdId)));
  return { state: result.state, events: result.events };
}

describe("map tree", () => {
  test("commands build a tree, children follow create and move, and fold matches live", () => {
    const initial = initialWorldState("camp", "Test");
    let state = initial;
    const events: GameEvent[] = [];
    for (const [id, name] of [
      ["a", "Alpha"],
      ["b", "Bravo"],
      ["c", "Charlie"],
    ] as const) {
      const step = run(state, { kind: "createMap", parentMapId: "world", name, mapKind: "site" }, id);
      state = step.state;
      events.push(...step.events);
    }
    expect(mapChildren(state, "world")).toEqual(["map_a", "map_b", "map_c"]);
    expect(state.maps["map_a"]?.parentMapId).toBe("world");
    expect(Object.hasOwn(state.maps["map_a"] ?? {}, "children")).toBe(false);

    const moved = run(state, { kind: "moveMap", mapId: "map_a", newParent: "map_b" }, "mv");
    state = moved.state;
    events.push(...moved.events);
    expect(state.maps["map_a"]?.parentMapId).toBe("map_b");
    expect(mapChildren(state, "world")).toEqual(["map_b", "map_c"]);
    expect(mapChildren(state, "map_b")).toEqual(["map_a"]);
    const paths = moved.events[0]?.patches.map((patch) => patch.path.join(".")) ?? [];
    expect(paths.some((path) => path.includes("children"))).toBe(false);
    expect(paths).toEqual(["maps.map_a.parentMapId", "maps.map_a.linkSeq"]);

    const beforeCycle = canonicalJson(state);
    const cycle = execute(state, env({ kind: "moveMap", mapId: "map_b", newParent: "map_a" }, "cyc"));
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) {
      expect(cycle.reason).toBe("mapCycle");
    }
    expect(canonicalJson(state)).toBe(beforeCycle);

    const back = run(state, { kind: "moveMap", mapId: "map_a", newParent: "world" }, "back");
    state = back.state;
    events.push(...back.events);
    expect(mapChildren(state, "world")).toEqual(["map_b", "map_c", "map_a"]);
    expect(mapChildren(state, "map_b")).toEqual([]);

    const rootMove = execute(state, env({ kind: "moveMap", mapId: state.worldMapId, newParent: "map_b" }, "root"));
    expect(rootMove.ok).toBe(false);
    if (!rootMove.ok) {
      expect(rootMove.reason).toBe("invariant");
    }

    const parentEdit = execute(state, env({ kind: "editMap", mapId: "map_c", patch: [{ op: "set", path: ["parentMapId"], value: "map_b" }] }, "ed"));
    expect(parentEdit.ok).toBe(false);
    if (!parentEdit.ok) {
      expect(parentEdit.reason).toBe("schema");
    }

    expect(canonicalJson(fold(initial, events))).toBe(canonicalJson(state));

    const undone = normalizeState(applyInverseHistory(state, back.events, state.version - back.events.length));
    const withoutBack = fold(initial, events.slice(0, -back.events.length));
    expect(canonicalJson(undone)).toBe(canonicalJson(withoutBack));
  });

  test("the campaign root is worldMapId, and a generation tag does not choose it", () => {
    let state = initialWorldState("camp", "Test");
    const tagged = run(
      state,
      { kind: "createMap", parentMapId: "world", name: "Tagged", mapKind: "region", generationTags: ["world"] },
      "tag",
    );
    state = tagged.state;
    expect(state.worldMapId).toBe("world");
    expect(state.maps["map_tag"]?.generationTags).toEqual(["world"]);

    const loose = run(state, { kind: "createMap", name: "Wilds", mapKind: "region", prompt: "hills", description: "open" }, "wilds");
    state = loose.state;
    expect(state.maps["map_wilds"]?.parentMapId).toBeNull();
    expect(state.worldMapId).toBe("world");
    const set = run(state, { kind: "setWorldMap", mapId: "map_wilds" }, "root");
    state = set.state;
    expect(state.worldMapId).toBe("map_wilds");
    expect(state.maps["map_wilds"]?.parentMapId).toBeNull();
    expect(Object.hasOwn(state.maps["map_wilds"] ?? {}, "root")).toBe(false);
    expect(set.events[0]?.patches.map((patch) => patch.path.join("."))).toEqual(["worldMapId"]);

    const child = execute(state, env({ kind: "setWorldMap", mapId: "map_tag" }, "child"));
    expect(child.ok).toBe(false);
    const grid = run(state, { kind: "createMap", name: "Pit", mapKind: "region", grid: { cols: 4, rows: 4, squareFt: 5, blocked: [] } }, "pit");
    expect(execute(grid.state, env({ kind: "setWorldMap", mapId: "map_pit" }, "grid")).ok).toBe(false);
    const town = run(state, { kind: "createMap", name: "Town", mapKind: "settlement" }, "town");
    expect(execute(town.state, env({ kind: "setWorldMap", mapId: "map_town" }, "town")).ok).toBe(false);

    const movedOld = run(state, { kind: "moveMap", mapId: "world", newParent: "map_wilds" }, "old");
    expect(movedOld.state.maps["world"]?.parentMapId).toBe("map_wilds");
    expect(mapChildren(movedOld.state, "map_wilds")).toContain("world");
    expect(canonicalJson(fold(initialWorldState("camp", "Test"), [...tagged.events, ...loose.events, ...set.events, ...movedOld.events]))).toBe(
      canonicalJson(movedOld.state),
    );

    const same = run(movedOld.state, { kind: "setWorldMap", mapId: "map_wilds" }, "same");
    const reverted = normalizeState(applyInverseHistory(same.state, same.events, same.state.version - same.events.length));
    expect(canonicalJson(reverted)).toBe(canonicalJson(movedOld.state));
  });

  test("generated maps and entities start GM-only until reveal", () => {
    const initial = initialWorldState("camp", "Test");
    const made = run(initial, { kind: "createMap", parentMapId: "world", name: "Town", mapKind: "settlement" }, "town");
    expect(made.state.maps["map_town"]?.visibility).toBe("all");
    expect(made.state.maps["map_town"]?.prompt).toBe("");
    expect(made.state.maps["map_town"]?.description).toBe("");
    expect(made.state.maps["map_town"]?.generationTags).toEqual([]);

    const hidden = run(
      made.state,
      { kind: "createMap", parentMapId: "world", name: "Vault", mapKind: "site", generated: true, prompt: "secret", description: "locked" },
      "vault",
    );
    expect(hidden.state.maps["map_vault"]?.visibility).toBe("gm");
    const spawned = run(
      hidden.state,
      {
        kind: "spawnEntity",
        from: { freeform: { name: "Ada", kind: "pc" } },
        at: { kind: "map", mapId: "map_vault" },
        generated: true,
        generationTags: ["coastal"],
      },
      "ada",
    );
    expect(spawned.state.entities["ent_ada"]?.visibility).toBe("gm");
    expect(spawned.state.entities["ent_ada"]?.generationTags).toEqual(["coastal"]);

    const mapShown = run(spawned.state, { kind: "reveal", id: "map_vault" }, "showmap");
    expect(mapShown.state.maps["map_vault"]?.visibility).toBe("all");
    const entShown = run(mapShown.state, { kind: "reveal", id: "ent_ada" }, "showent");
    expect(entShown.state.entities["ent_ada"]?.visibility).toBe("all");
    const undone = normalizeState(applyInverseHistory(entShown.state, entShown.events, entShown.state.version - 1));
    expect(undone.entities["ent_ada"]?.visibility).toBe("gm");
    expect(canonicalJson(fold(initial, [...made.events, ...hidden.events, ...spawned.events, ...mapShown.events, ...entShown.events]))).toBe(
      canonicalJson(entShown.state),
    );

    const extra = validateMapNode({ ...made.state.maps["map_town"]!, children: ["nope"] });
    expect(extra.ok).toBe(false);
    expect(parseCommand({ kind: "createMap", name: "Loose", mapKind: "region" }).ok).toBe(true);
    expect(parseCommand({ kind: "createMap", mapKind: "region" }).ok).toBe(false);
    expect(parseCommand({ kind: "setWorldMap" }).ok).toBe(false);
    expect(parseCommand({ kind: "reveal" }).ok).toBe(false);
  });
});

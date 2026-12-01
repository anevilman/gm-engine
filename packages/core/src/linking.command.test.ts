import { describe, expect, test } from "bun:test";
import { canonicalJson } from "./canonical.ts";
import { execute } from "./execute.ts";
import { fold } from "./fold.ts";
import { initialWorldState } from "./state.ts";
import type { Command, CommandEnvelope, GameEvent, WorldState } from "./types.ts";

function env(command: Command, cmdId: string, causedBy?: number): CommandEnvelope {
  return {
    cmdId,
    source: "engine",
    actor: { kind: "engine" },
    visibility: "gm",
    ...(causedBy !== undefined ? { causedBy } : {}),
    command,
  };
}

function must(state: WorldState, command: Command, cmdId: string, causedBy?: number): { state: WorldState; events: GameEvent[] } {
  const result = execute(state, env(command, cmdId, causedBy));
  if (!result.ok) {
    throw new Error(result.detail);
  }
  return { state: result.state, events: result.events };
}

describe("linking commands", () => {
  test("moveMap, addLink, and flagLink log the decision and fold matches live", () => {
    let state = initialWorldState("camp", "Lands");
    const events: GameEvent[] = [];
    const region = must(state, { kind: "createMap", parentMapId: "world", name: "Downs", mapKind: "region", generationTags: ["region"] }, "reg");
    state = region.state;
    events.push(...region.events);
    const loose = must(state, { kind: "createMap", name: "Stone", mapKind: "site", generationTags: ["site"] }, "stone");
    state = loose.state;
    events.push(...loose.events);
    state = {
      ...state,
      maps: { ...state.maps, map_stone: { ...state.maps["map_stone"]!, unplaced: true } },
    };
    const named = must(state, { kind: "editMap", mapId: "map_reg", patch: [{ op: "set", path: ["name"], value: "Pinned Downs" }] }, "name");
    state = named.state;
    events.push(...named.events);
    expect(state.maps["map_reg"]?.nameFromGm).toBe(true);

    const moved = must(
      state,
      {
        kind: "moveMap",
        mapId: "map_stone",
        newParent: "map_reg",
        reason: "on the downs",
        model: "fake",
        attempt: 2,
        failures: [{ attempt: 1, kind: "timeout" }],
      },
      "mv",
    );
    state = moved.state;
    events.push(...moved.events);
    expect(state.maps["map_stone"]?.parentMapId).toBe("map_reg");
    expect(state.maps["map_stone"]?.unplaced).toBeUndefined();
    expect(state.maps["map_stone"]?.linkReview).toEqual({
      reason: "on the downs",
      model: "fake",
      attempt: 2,
      failures: [{ attempt: 1, kind: "timeout" }],
    });

    const spawned = must(
      state,
      {
        kind: "spawnEntity",
        from: { freeform: { name: "Company", kind: "feature" } as never },
        at: { kind: "map", mapId: "world" },
        generationTags: ["faction"],
      },
      "fac",
    );
    state = spawned.state;
    events.push(...spawned.events);
    state = {
      ...state,
      entities: { ...state.entities, ent_fac: { ...state.entities["ent_fac"]!, unplaced: true } },
    };
    const placed = must(
      state,
      {
        kind: "addLink",
        sourceId: "ent_fac",
        targetId: "map_reg",
        reason: "works the downs",
        placement: true,
        attempt: 1,
      },
      "place",
    );
    state = placed.state;
    events.push(...placed.events);
    expect(state.entities["ent_fac"]?.unplaced).toBeUndefined();
    expect(state.entities["ent_fac"]?.location).toEqual({ kind: "map", mapId: "map_reg" });
    expect(state.entities["ent_fac"]?.linkReview?.reason).toBe("works the downs");
    expect(state.links).toEqual([]);
    const rejectedParent = execute(
      state,
      env({ kind: "addLink", sourceId: "ent_fac", type: "parent", targetId: "map_reg", reason: "nested" }, "no-parent"),
    );
    expect(rejectedParent.ok).toBe(false);
    if (!rejectedParent.ok) {
      expect(rejectedParent.reason).toBe("schema");
      expect(rejectedParent.detail).toContain("parent");
    }

    const territory = must(
      state,
      { kind: "addLink", sourceId: "ent_fac", type: "territory", targetId: "map_reg", reason: "holds the downs", fallback: true, attempt: 2 },
      "ter",
    );
    state = territory.state;
    events.push(...territory.events);
    expect(state.links[0]).toMatchObject({ type: "territory", targetId: "map_reg", reason: "holds the downs", fallback: true });
    expect(state.entities["ent_fac"]?.location).toEqual({ kind: "map", mapId: "map_reg" });

    const flagged = must(state, { kind: "flagLink", id: "map_stone", flag: "noCandidate", reason: "no candidate" }, "flag");
    state = flagged.state;
    events.push(...flagged.events);
    expect(state.maps["map_stone"]?.linkReview?.flag).toBe("noCandidate");

    const started = must(state, { kind: "linkWorld" }, "go");
    expect(started.events[0]?.patches).toEqual([]);
    expect(started.events[0]?.command.type).toBe("linkWorld");
    events.push(...started.events);
    state = started.state;

    expect(canonicalJson(fold(initialWorldState("camp", "Lands"), events))).toBe(canonicalJson(state));

    const invented = execute(state, env({ kind: "addLink", sourceId: "ent_fac", type: "rivalry", targetId: "no-such", reason: "invented" }, "bad"));
    expect(invented.ok).toBe(false);
    if (!invented.ok) {
      expect(invented.reason).toBe("unknownRef");
    }
  });
});

import { describe, expect, test } from "bun:test";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, WorldState } from "../types.ts";
import { parseCommand } from "../commands/schemas.ts";
import {
  CELLAR_BACKGROUND,
  CELLAR_BACKGROUND_ASSET,
  cellarBlockedSquares,
  goblinCellarCreateMap,
  goblinCellarSpawn,
  goblinCellarStartEncounter,
} from "./goblin-cellar-fight.ts";

function env(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.detail);
  }
  return result;
}

function findCellar(state: WorldState): { id: string } {
  const cellar = Object.values(state.maps).find((map) => map.name === "Cellar" && map.kind === "battlemap");
  expect(cellar).toBeDefined();
  return { id: cellar!.id };
}

describe("map background and goblin cellar demo", () => {
  test("createMap accepts a background and editMap can set or clear it", () => {
    expect(parseCommand(goblinCellarCreateMap()).ok).toBe(true);
    expect(
      parseCommand({
        kind: "createMap",
        parentMapId: "world",
        name: "Cellar",
        mapKind: "battlemap",
        background: { asset: "https://evil.example/x.jpg" },
      }).ok,
    ).toBe(false);
    expect(
      parseCommand({
        kind: "editMap",
        mapId: "map_cellar",
        patch: [{ op: "set", path: ["background"], value: CELLAR_BACKGROUND }],
      }).ok,
    ).toBe(true);

    let state = initialWorldState("camp", "Test");
    const created = must(
      execute(
        state,
        env(
          {
            kind: "createMap",
            parentMapId: "world",
            name: "Hall",
            mapKind: "battlemap",
            grid: { cols: 4, rows: 4, squareFt: 5, blocked: [] },
          },
          "hall",
        ),
      ),
    );
    state = created.state;
    expect(state.maps["map_hall"]?.background).toBeUndefined();

    const set = must(
      execute(
        state,
        env(
          {
            kind: "editMap",
            mapId: "map_hall",
            patch: [{ op: "set", path: ["background"], value: CELLAR_BACKGROUND }],
          },
          "bg",
        ),
      ),
    );
    expect(set.state.maps["map_hall"]?.background).toEqual(CELLAR_BACKGROUND);

    const cleared = must(
      execute(
        set.state,
        env({ kind: "editMap", mapId: "map_hall", patch: [{ op: "delete", path: ["background"] }] }, "nobg"),
      ),
    );
    expect(cleared.state.maps["map_hall"]?.background).toBeUndefined();
  });

  test("the goblin cellar demo commands create a background map, two goblins, and an encounter", () => {
    let state = initialWorldState("camp", "Test");
    const events = [];
    const created = must(execute(state, env(goblinCellarCreateMap(), "cellar")));
    state = created.state;
    events.push(...created.events);
    const cellarId = findCellar(state).id;
    expect(cellarId).toBe("map_cellar");
    const map = state.maps[cellarId]!;
    expect(map.background?.asset).toBe(CELLAR_BACKGROUND_ASSET);
    expect(map.grid?.cols).toBe(16);
    expect(map.grid?.rows).toBe(12);
    expect(map.grid?.blocked).toEqual(cellarBlockedSquares());

    const a = must(execute(state, env(goblinCellarSpawn(cellarId, 0), "goblin-a")));
    state = a.state;
    events.push(...a.events);
    const b = must(execute(state, env(goblinCellarSpawn(cellarId, 1), "goblin-b")));
    state = b.state;
    events.push(...b.events);
    const goblinA = state.entities["ent_goblin-a"];
    const goblinB = state.entities["ent_goblin-b"];
    expect(goblinA?.name).toBe("Goblin A");
    expect(goblinB?.name).toBe("Goblin B");
    expect(goblinA?.kind).toBe("creature");
    expect(goblinB?.kind).toBe("creature");
    if (goblinA && goblinA.kind === "creature" && goblinB && goblinB.kind === "creature") {
      expect(goblinA.fields.side).toBe("a");
      expect(goblinB.fields.side).toBe("b");
    }
    expect(goblinA?.location).toEqual({ kind: "map", mapId: cellarId, at: { x: 6, y: 5 } });
    expect(goblinB?.location).toEqual({ kind: "map", mapId: cellarId, at: { x: 11, y: 4 } });

    const started = must(
      execute(state, env(goblinCellarStartEncounter(cellarId, ["ent_goblin-a", "ent_goblin-b"]), "fight")),
    );
    state = started.state;
    events.push(...started.events);
    expect(state.encounter?.mapId).toBe(cellarId);
    expect(new Set(state.encounter?.order)).toEqual(new Set(["ent_goblin-a", "ent_goblin-b"]));
    expect(fold(initialWorldState("camp", "Test"), events)).toEqual(state);
  });
});

import { describe, expect, test } from "bun:test";
import { execute } from "../execute.ts";
import { isCreature } from "../location.ts";
import { initialWorldState } from "../state.ts";
import type { Command, CommandEnvelope, CommandResult, WorldState } from "../types.ts";
import { fighterSkeletonCreateMap, fighterSkeletonSpawn, fighterSkeletonStartEncounter } from "./fighter-skeleton.ts";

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
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function run(state: WorldState, command: Command, cmdId: string): WorldState {
  return must(execute(state, env(command, cmdId))).state;
}

describe("fighter vs skeleton demo", () => {
  test("places a fighter, a skeleton guard, and two goblins and starts the encounter", () => {
    let state = run(initialWorldState("camp", "Demo"), fighterSkeletonCreateMap(), "map");
    const mapId = Object.values(state.maps).find((map) => map.name === "Cellar")?.id;
    expect(mapId).toBeDefined();
    state = run(state, fighterSkeletonSpawn(mapId!, 0), "f");
    state = run(state, fighterSkeletonSpawn(mapId!, 1), "s");
    state = run(state, fighterSkeletonSpawn(mapId!, 2), "g1");
    state = run(state, fighterSkeletonSpawn(mapId!, 3), "g2");
    const fighter = Object.values(state.entities).find((entity) => entity.name === "Fighter");
    const skeleton = Object.values(state.entities).find((entity) => entity.name === "Skeleton");
    expect(fighter?.kind).toBe("pc");
    const hooks = skeleton && isCreature(skeleton) ? skeleton.fields.effects.find((effect) => effect.slug === "iwr")?.hooks ?? [] : [];
    expect(hooks).toContainEqual({ kind: "iwr", iwr: "resistance", type: "slashing", value: 5, reach: "self" });
    const ids = ["Fighter", "Skeleton", "Goblin A", "Goblin B"].map((name) => Object.values(state.entities).find((entity) => entity.name === name)?.id);
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    state = run(state, fighterSkeletonStartEncounter(mapId!, ids as string[]), "enc");
    expect(state.encounter?.order).toHaveLength(4);
    expect(state.encounter?.mapId).toBe(mapId);
  });
});

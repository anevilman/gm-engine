import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import "../registry.generated.ts";
import { canonicalJson } from "../canonical.ts";
import { execute } from "../execute.ts";
import { fold } from "../fold.ts";
import { initialWorldState } from "../state.ts";
import type { CommandResult, WorldState } from "../types.ts";
import { buildGeneratorCatalog } from "./load.ts";
import type { GeneratorCatalog } from "./types.ts";

const fixtureDir = join(import.meta.dir, "../__fixtures__/generators");

function catalog(): GeneratorCatalog {
  const docs = readdirSync(fixtureDir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => ({ text: readFileSync(join(fixtureDir, name), "utf8"), file: name }));
  const built = buildGeneratorCatalog(docs);
  if (!built.ok) {
    throw new Error(`${built.generatorId}:${built.line} ${built.detail}`);
  }
  return built.catalog;
}

function env(generatorId: string, cmdId = "g1", actor: { kind: "gm" } | { kind: "player"; pcId: string } = { kind: "gm" }) {
  return {
    cmdId,
    source: "player" as const,
    actor,
    visibility: "all" as const,
    command: { kind: "runGenerator" as const, generatorId },
  };
}

function must(result: CommandResult): Extract<CommandResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(JSON.stringify(result));
  }
  return result;
}

function run(generatorId: string, cmdId = "g1", generators: GeneratorCatalog = catalog()) {
  return execute(initialWorldState("camp", "Test"), env(generatorId, cmdId), { generators });
}

function sourced(state: WorldState, id: string) {
  return [
    ...Object.values(state.maps).filter((map) => map.sourceGeneratorId === id),
    ...Object.values(state.entities).filter((entity) => entity.kind !== "activity" && entity.sourceGeneratorId === id),
  ];
}

describe("generator runner", () => {
  test("the same seed rolls the same tree and fold matches live", () => {
    const generators = catalog();
    const start = initialWorldState("camp", "Test");
    const first = must(execute(start, env("fixture.pocket", "pocket"), { generators }));
    const second = must(execute(initialWorldState("camp", "Test"), env("fixture.pocket", "pocket"), { generators }));
    expect(canonicalJson(first.state)).toBe(canonicalJson(second.state));
    expect(canonicalJson(fold(start, first.events))).toBe(canonicalJson(first.state));
    expect(first.events[0]?.command.type).toBe("runGenerator");
    expect(first.events.some((event) => event.command.type === "tableRolled")).toBe(true);
    expect(first.events.some((event) => event.command.type === "generated")).toBe(true);
    const dice = first.events.flatMap((event) => event.dice ?? []);
    expect(dice.length).toBeGreaterThan(0);
    for (const roll of dice) {
      expect(roll.faces.length).toBeGreaterThan(0);
    }
    const pocket = Object.values(first.state.maps).find((map) => map.sourceGeneratorId === "fixture.pocket");
    expect(pocket?.name).toBe("Pocket");
    expect(pocket?.visibility).toBe("gm");
    expect(pocket?.parentMapId).toBe("world");
    expect(pocket?.pendingGenerators?.[0]).toMatchObject({ deferred: true, generator: "fixture.cave" });
    expect(pocket?.generationRefs?.[0]).toMatchObject({ kind: "map", tags: ["region"], id: pocket?.id });
    const npcs = sourced(first.state, "fixture.npc");
    expect(npcs.length).toBeGreaterThan(0);
    expect(npcs.every((npc) => npc.name === "" && npc.visibility === "gm")).toBe(true);
    expect(sourced(first.state, "fixture.cave").every((map) => map.unplaced === true && "parentMapId" in map && map.parentMapId === null)).toBe(true);
    expect(first.state.pending).toBeNull();
  });

  test("a loose result stays unplaced", () => {
    const result = must(run("fixture.loose", "loose"));
    const caves = sourced(result.state, "fixture.cave");
    expect(caves).toHaveLength(1);
    const cave = result.state.maps[caves[0]!.id];
    expect(cave?.parentMapId).toBeNull();
    expect(cave?.unplaced).toBe(true);
    expect(cave?.looseTags).toEqual(["site"]);
    expect(cave?.visibility).toBe("gm");
  });

  test("within keeps matches inside the host subtree", () => {
    const result = must(run("fixture.within", "within"));
    const sites = sourced(result.state, "fixture.site");
    expect(sites).toHaveLength(2);
    const loose = sites.find((site) => "unplaced" in site && site.unplaced === true);
    const child = sites.find((site) => !("unplaced" in site && site.unplaced === true));
    expect(loose && "parentMapId" in loose && loose.parentMapId).toBeNull();
    const npcs = sourced(result.state, "fixture.npc");
    expect(npcs).toHaveLength(1);
    const npc = npcs[0];
    expect(child?.id).toBeTruthy();
    expect(npc && "location" in npc && npc.location).toEqual({ kind: "map", mapId: child?.id ?? "" });
  });

  test("depth limit rejects a loop and writes nothing", () => {
    const state = initialWorldState("camp", "Test");
    const result = execute(state, env("fixture.loop", "loop"), { generators: catalog() });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("depthLimit");
    }
    expect(state.version).toBe(0);
    expect(Object.keys(state.maps)).toEqual(["world"]);
  });

  test("at-most rerolls then flags and creates none; at-least rolls extras", () => {
    const result = must(run("fixture.quota", "quota"));
    expect(sourced(result.state, "fixture.one")).toHaveLength(0);
    expect(sourced(result.state, "fixture.two")).toHaveLength(3);
    expect(result.state.generationFlags).toEqual([{ code: "quota", generatorId: "fixture.one", detail: "at-most" }]);
  });

  test("unique skips a repeated entry and the shortfall is flagged", () => {
    const result = must(run("fixture.unique", "unique"));
    expect(sourced(result.state, "fixture.one")).toHaveLength(1);
    expect(result.state.generationFlags.some((flag) => flag.code === "unique" && flag.detail === "entry repeated")).toBe(true);
    expect(result.state.generationFlags.some((flag) => flag.code === "quota" && flag.detail === "at-least")).toBe(true);
  });

  test("a player is denied and an unknown id or missing catalog is unknownRef", () => {
    const generators = catalog();
    const state = initialWorldState("camp", "Test");
    const player = execute(state, env("fixture.pocket", "p", { kind: "player", pcId: "ent_pc" }), { generators });
    expect(player.ok).toBe(false);
    if (!player.ok) {
      expect(player.reason).toBe("notPermitted");
    }
    const missing = execute(state, env("fixture.missing", "m"), { generators });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reason).toBe("unknownRef");
    }
    const bare = execute(state, env("fixture.pocket", "b"));
    expect(bare.ok).toBe(false);
    if (!bare.ok) {
      expect(bare.reason).toBe("unknownRef");
      expect(bare.detail).toContain("catalog");
    }
    const schema = execute(state, { cmdId: "s", source: "player", actor: { kind: "gm" }, command: { kind: "runGenerator" } }, { generators });
    expect(schema.ok).toBe(false);
    if (!schema.ok) {
      expect(schema.reason).toBe("schema");
    }
  });
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildGeneratorCatalog, canonicalJson, type Command } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function catalog() {
  const fixtureDir = join(import.meta.dir, "../../core/src/__fixtures__/generators");
  const docs = readdirSync(fixtureDir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => ({ text: readFileSync(join(fixtureDir, name), "utf8"), file: name }));
  const built = buildGeneratorCatalog(docs);
  if (!built.ok) {
    throw new Error(built.detail);
  }
  return built.catalog;
}

describe("generator projection", () => {
  test("rebuild from the log matches the live map generation columns", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-gen-"));
    dirs.push(dir);
    const store = CampaignStore.create(dir, "camp", "Gens");
    const command: Command = { kind: "runGenerator", generatorId: "fixture.pocket" };
    const applied = store.apply(
      { cmdId: "pocket", source: "player", actor: { kind: "gm" }, visibility: "all", command },
      { generators: catalog() },
    );
    expect(applied.ok).toBe(true);
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    const pocket = Object.values(store.readLive().maps).find((map) => map.sourceGeneratorId === "fixture.pocket");
    expect(pocket?.pendingGenerators?.[0]).toMatchObject({ deferred: true, generator: "fixture.cave" });
    expect(store.readLive().generationFlags).toEqual([]);
    store.close();
  });

  test("createWorld rebuilds the shipped world from the log", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-world-"));
    dirs.push(dir);
    const contentDir = join(import.meta.dir, "../../content/generators");
    const docs = readdirSync(contentDir)
      .filter((name) => name.endsWith(".yaml"))
      .sort()
      .map((name) => ({ text: readFileSync(join(contentDir, name), "utf8"), file: name }));
    const built = buildGeneratorCatalog(docs);
    if (!built.ok) {
      throw new Error(built.detail);
    }
    const store = CampaignStore.create(dir, "camp", "Lands");
    const command: Command = { kind: "createWorld", generatorId: "world.classic-fantasy", seed: "north" };
    const applied = store.apply(
      { cmdId: "world", source: "player", actor: { kind: "gm" }, visibility: "all", command },
      { generators: built.catalog },
    );
    expect(applied.ok).toBe(true);
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    const live = store.readLive();
    expect(live.worldMapId).not.toBe("world");
    expect(live.maps[live.worldMapId]?.generationTags).toContain("world");
    store.close();
  });
});

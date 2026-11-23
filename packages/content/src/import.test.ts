import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DenylistImportError, importDocuments, importFoundryTree, mapRuleElement, mergeCatalog, renderScuttleActivity, type CatalogFile } from "./import-foundry.ts";

const root = join(import.meta.dir, "../../..");
const foundry = "/workspace/gm-engine-logs/pf2e-gm-archive-2026-11-02/research/foundry-pf2e";
const denylistText = readFileSync(join(root, "packages/content/reserved-denylist.txt"), "utf8");
const allowlistText = readFileSync(join(root, "packages/content/reserved-allowlist.txt"), "utf8");

function withLf(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function orcNpc(name: string, license = "ORC"): Record<string, unknown> {
  return {
    name,
    type: "npc",
    _id: "fixture",
    system: {
      details: {
        publication: { license, remaster: license === "ORC", title: "Monster Core" },
        level: { value: 1 },
      },
      attributes: { hp: { max: 4, value: 4 }, ac: { value: 12 }, speed: { value: 25 } },
      traits: { size: { value: "med" }, value: ["humanoid"] },
      perception: { mod: 1 },
      saves: { fortitude: { value: 2 }, reflex: { value: 2 }, will: { value: 2 } },
    },
    items: [],
  };
}

describe("foundry import", () => {
  test("an OGL doc is skipped and listed", () => {
    const result = importDocuments([{ path: "ogre.json", doc: orcNpc("Ogre", "OGL") }], {
      foundryCommit: "be4ab21be8ffed44385c0038c05d41b61dceb68b",
      denylistText,
      allowlistText,
    });
    expect(result.catalog.templates).toEqual([]);
    expect(result.report.skipped.some((row) => row.path === "ogre.json" && row.reasons.some((reason) => reason.includes("OGL")))).toBe(true);
  });

  test("a denylist hit fails the import and does not require a write", () => {
    expect(() =>
      importDocuments([{ path: "scout.json", doc: orcNpc("Golarion Scout") }], {
        foundryCommit: "be4ab21be8ffed44385c0038c05d41b61dceb68b",
        denylistText,
        allowlistText,
      }),
    ).toThrow(DenylistImportError);
  });

  test("goblin-warrior template snapshot matches the imported numbers", () => {
    const catalog = JSON.parse(readFileSync(join(root, "packages/content/data/templates.json"), "utf8")) as CatalogFile;
    const row = catalog.templates.find((item) => item.id === "goblin-warrior" && item.version === 1);
    expect(row).toBeDefined();
    expect(catalog.foundryCommit).toBe("be4ab21be8ffed44385c0038c05d41b61dceb68b");
    expect(row?.source).toMatchObject({
      pack: "pathfinder-monster-core",
      foundryId: "fLLKuOXwPq1Iq0U4",
      foundryCommit: "be4ab21be8ffed44385c0038c05d41b61dceb68b",
      license: "ORC",
    });
    const data = row?.data ?? {};
    expect(data["level"]).toBe(-1);
    expect(data["ac"]).toBe(16);
    expect(data["hp"]).toEqual({ current: 6, temp: 0, max: 6 });
    expect(data["perception"]).toBe(2);
    expect(data["saves"]).toEqual({ fortitude: 5, reflex: 7, will: 3 });
    expect(data["speed"]).toBe(25);
    expect(data["skills"]).toEqual({ acrobatics: 5, athletics: 2, nature: 1, stealth: 5 });
    expect(data["traits"]).toEqual(["goblin", "humanoid"]);
    expect(data["ammo"]).toEqual({ arrows: 10 });
    const strikes = data["strikes"] as { id: string; attackBonus: number; traits: string[]; rangeIncrement?: number; ammo?: string }[];
    expect(strikes[0]).toMatchObject({ id: "dogslicer", attackBonus: 7, traits: ["agile", "backstabber", "finesse"] });
    expect(strikes[1]).toMatchObject({ id: "shortbow", attackBonus: 7, traits: ["deadly-d10", "reload-0"], rangeIncrement: 60, ammo: "arrows" });
    const activity = readFileSync(join(root, "packages/core/src/content/generated/goblin-scuttle.activity.ts"), "utf8");
    expect(withLf(activity)).toBe(withLf(renderScuttleActivity("goblin-scuttle")));
  });

  test("re-import of the same data keeps the version and a change adds one", () => {
    const catalog = JSON.parse(readFileSync(join(root, "packages/content/data/templates.json"), "utf8")) as CatalogFile;
    const again = mergeCatalog(catalog, catalog.templates.map((row) => ({ ...row, version: 1 })), catalog.foundryCommit);
    expect(again.templates.filter((row) => row.id === "goblin-warrior").map((row) => row.version)).toEqual([1]);
    const changed = catalog.templates[0];
    expect(changed).toBeDefined();
    const next = mergeCatalog(
      catalog,
      [{ ...changed!, version: 1, data: { ...changed!.data, hp: { current: 9, temp: 0, max: 9 } } }],
      catalog.foundryCommit,
    );
    const versions = next.templates.filter((row) => row.id === "goblin-warrior");
    expect(versions.map((row) => row.version)).toEqual([1, 2]);
    expect(versions[0]?.data["hp"]).toEqual({ current: 6, temp: 0, max: 6 });
    expect(versions[1]?.data["hp"]).toEqual({ current: 9, temp: 0, max: 9 });
  });

  test("attribute immunities and resistances become iwr hooks", () => {
    const doc = orcNpc("Bone Guard");
    const system = doc["system"] as { attributes: Record<string, unknown> };
    system.attributes["immunities"] = [{ type: "poison", exceptions: [] }];
    system.attributes["resistances"] = [{ type: "slashing", value: 5, exceptions: ["magic"] }];
    system.attributes["weaknesses"] = [{ type: "bludgeoning", value: 2 }];
    const result = importDocuments([{ path: "bone.json", doc }], {
      foundryCommit: "be4ab21be8ffed44385c0038c05d41b61dceb68b",
      denylistText,
      allowlistText,
    });
    const data = result.catalog.templates[0]?.data ?? {};
    expect(data["immunities"]).toBeUndefined();
    expect(data["resistances"]).toBeUndefined();
    expect(data["weaknesses"]).toBeUndefined();
    const effects = data["effects"] as { id: string; hooks: Record<string, unknown>[] }[];
    expect(effects.find((effect) => effect.id === "eff_iwr")?.hooks).toEqual([
      { kind: "iwr", iwr: "immunity", type: "poison", reach: "self" },
      { kind: "iwr", iwr: "weakness", type: "bludgeoning", reach: "self", value: 2 },
      { kind: "iwr", iwr: "resistance", type: "slashing", reach: "self", value: 5, exceptions: ["magic"] },
    ]);
    expect(result.report.ignored.some((row) => row.field === "resistances")).toBe(false);
  });

  test("FlatModifier and Resistance map; anything else is unmapped", () => {
    expect(mapRuleElement({ key: "FlatModifier", selector: "ac", type: "circumstance", value: 1, slug: "cover" }).hook).toMatchObject({
      kind: "modifier",
      mod: { slug: "cover", type: "circumstance", selector: "ac", value: 1 },
    });
    expect(mapRuleElement({ key: "Resistance", type: "fire", value: 5 }).hook).toMatchObject({
      kind: "iwr",
      iwr: "resistance",
      type: "fire",
      value: 5,
      reach: "self",
    });
    expect(mapRuleElement({ key: "FlatModifier", selector: "ac", type: "circumstance", value: 1, predicate: [] }).unmapped?.reason).toContain(
      "predicate",
    );
    expect(mapRuleElement({ key: "Note" }).unmapped?.key).toBe("Note");
  });

  test("re-running the importer against the Foundry clone matches the committed slice", () => {
    const creature = join(foundry, "packs/pf2e/pathfinder-monster-core/goblin-warrior.json");
    if (!existsSync(creature)) {
      return;
    }
    const commit = execSync("git rev-parse HEAD", { cwd: foundry, encoding: "utf8" }).trim();
    const result = importFoundryTree(foundry, { foundryCommit: commit, denylistText, allowlistText });
    const committed = JSON.parse(readFileSync(join(root, "packages/content/data/templates.json"), "utf8")) as CatalogFile;
    expect(result.catalog).toEqual(committed);
    expect(withLf(result.activitySource)).toBe(withLf(readFileSync(join(root, "packages/core/src/content/generated/goblin-scuttle.activity.ts"), "utf8")));
  });
});

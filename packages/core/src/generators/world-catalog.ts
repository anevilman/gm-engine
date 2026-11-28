import type { DraftWriter } from "../draft.ts";
import { campaignRootProblem } from "../map-tree.ts";
import type { RejectReason } from "../types.ts";
import type { GeneratorCatalog, GeneratorLicense, GeneratorTable } from "./types.ts";

/**
 * Generation tag that marks a world-generator map.
 * The picker and `createWorld` read this. The runner does not.
 */
export const WORLD_GENERATOR_TAG = "world";

export interface WorldGeneratorListing {
  id: string;
  label: string;
  license: GeneratorLicense;
}

export function generatorLabel(table: GeneratorTable): string {
  const name = table.name?.trim();
  return name && name.length > 0 ? name : table.id;
}

/** True when an entry outputs a map carrying `tag`. */
export function isWorldGenerator(table: GeneratorTable, tag: string = WORLD_GENERATOR_TAG): boolean {
  return table.entries.some((entry) => entry.output === "map" && entry.tags.includes(tag));
}

/** World generators only, sorted by id. Anything else is omitted. */
export function listWorldGenerators(catalog: GeneratorCatalog, tag: string = WORLD_GENERATOR_TAG): WorldGeneratorListing[] {
  const rows: WorldGeneratorListing[] = [];
  for (const table of catalog.tables.values()) {
    if (!isWorldGenerator(table, tag)) {
      continue;
    }
    rows.push({ id: table.id, label: generatorLabel(table), license: table.license });
  }
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rows;
}

/** Label for any loaded generator. The inspector uses this for the source line. */
export function generatorSummary(catalog: GeneratorCatalog, id: string): WorldGeneratorListing | undefined {
  const table = catalog.tables.get(id);
  if (!table) {
    return undefined;
  }
  return { id: table.id, label: generatorLabel(table), license: table.license };
}

type ClaimResult = { ok: true } | { ok: false; reason: RejectReason; detail: string };

/**
 * Point the campaign at a map that was just placed with no parent.
 * Same checks as `setWorldMap`. When the new map has no effects, it copies the
 * previous root's effects so world rules stay on the campaign root.
 */
export function claimGeneratedRoot(writer: DraftWriter, placed: { id: string; output: "map" | "entity" }): ClaimResult {
  if (placed.output !== "map") {
    return { ok: false, reason: "invariant", detail: "the campaign root must be a map" };
  }
  const map = writer.working.maps[placed.id];
  if (!map) {
    return { ok: false, reason: "unknownRef", detail: `unknown map ${placed.id}` };
  }
  const problem = campaignRootProblem(map);
  if (problem) {
    return { ok: false, reason: "invariant", detail: problem };
  }
  const previous = writer.working.maps[writer.working.worldMapId];
  if (map.effects.length === 0 && previous && previous.id !== map.id && previous.effects.length > 0) {
    writer.set(["maps", map.id, "effects"], structuredClone(previous.effects));
  }
  writer.set(["worldMapId"], map.id);
  return { ok: true };
}

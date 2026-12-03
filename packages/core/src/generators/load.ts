import { z } from "zod";
import { isAttributeTable } from "../features.ts";
import { MAP_KINDS } from "../types.ts";
import { normalizeRun, parseRun } from "./run-syntax.ts";
import { GENERATOR_LICENSES, type GeneratorCatalog, type GeneratorEntry, type GeneratorLoadError, type GeneratorTable, type RunSpec } from "./types.ts";
import { parseYaml, type YamlLoc } from "./yaml.ts";

const ENTITY_KINDS = new Set(["npc", "creature", "item", "feature"]);
const ID = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/;

const RunSpecSchema = z
  .object({
    deferred: z.literal(true).optional(),
    generator: z.string().optional(),
    count: z.object({ fixed: z.number().int().positive().optional(), formula: z.string().optional() }).strict().optional(),
    each: z.object({ kind: z.enum(["map", "entity"]), tags: z.array(z.string().min(1)).min(1) }).strict().optional(),
    within: z.object({ kind: z.enum(["map", "entity"]), tags: z.array(z.string().min(1)).min(1) }).strict().optional(),
    chance: z.number().int().min(0).max(100).optional(),
    pick: z.string().optional(),
    ref: z.object({ kind: z.enum(["map", "entity"]), tags: z.array(z.string().min(1)).min(1) }).strict().optional(),
    unique: z.enum(["run", "world"]).optional(),
    atMost: z.object({ fixed: z.number().int().positive().optional(), formula: z.string().optional() }).strict().optional(),
    atLeast: z.object({ fixed: z.number().int().positive().optional(), formula: z.string().optional() }).strict().optional(),
    attach: z.union([z.enum(["loose", "child"]), z.object({ ancestor: z.string().min(1) }).strict()]).optional(),
    looseTags: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict();

function err(generatorId: string, line: number, detail: string, file?: string): GeneratorLoadError {
  return { ok: false, generatorId, line, detail, ...(file ? { file } : {}) };
}

function mapGet(doc: YamlLoc, key: string): { line: number; value: YamlLoc } | undefined {
  if (doc.t !== "map") {
    return undefined;
  }
  return doc.entries.find((entry) => entry.key === key);
}

function scalar(loc: YamlLoc | undefined): unknown {
  if (!loc || loc.t !== "scalar") {
    return undefined;
  }
  return loc.value;
}

interface LoadedRun {
  run: RunSpec;
  line: number;
}

function loadRuns(loc: YamlLoc | undefined, generatorId: string, file?: string): { ok: true; runs: LoadedRun[] } | GeneratorLoadError {
  if (!loc || (loc.t === "scalar" && loc.value === null)) {
    return { ok: true, runs: [] };
  }
  if (loc.t !== "list") {
    return err(generatorId, loc.line, "run must be a list", file);
  }
  const runs: LoadedRun[] = [];
  for (const item of loc.items) {
    if (item.t === "scalar" && typeof item.value === "string") {
      const parsed = parseRun(item.value);
      if (!parsed.ok) {
        return err(generatorId, item.line, parsed.detail, file);
      }
      runs.push({ run: parsed.run, line: item.line });
      continue;
    }
    if (item.t === "map") {
      const plain: Record<string, unknown> = {};
      for (const entry of item.entries) {
        if (entry.value.t === "scalar") {
          plain[entry.key] = entry.value.value;
        } else if (entry.value.t === "map") {
          const nested: Record<string, unknown> = {};
          for (const child of entry.value.entries) {
            if (child.value.t !== "scalar") {
              return err(generatorId, child.line, `run field ${entry.key} is too deep`, file);
            }
            nested[child.key] = child.value.value;
          }
          plain[entry.key] = nested;
        } else if (entry.value.t === "list" && (entry.key === "tags" || entry.key === "looseTags")) {
          plain[entry.key] = entry.value.items.map((child) => (child.t === "scalar" ? child.value : null));
        } else {
          return err(generatorId, entry.line, `run field ${entry.key} must be a scalar or a map`, file);
        }
      }
      const parsed = normalizeRun(plain);
      if (!parsed.ok) {
        return err(generatorId, item.line, parsed.detail, file);
      }
      runs.push({ run: parsed.run, line: item.line });
      continue;
    }
    return err(generatorId, item.line, "run entry must be a string or a map", file);
  }
  return { ok: true, runs };
}

function stringList(loc: YamlLoc | undefined, generatorId: string, file?: string): { ok: true; tags: string[] } | GeneratorLoadError {
  if (!loc) {
    return { ok: true, tags: [] };
  }
  const raw = loc.t === "scalar" ? loc.value : undefined;
  const values = Array.isArray(raw) ? raw : null;
  if (!values || values.some((tag) => typeof tag !== "string" || tag.length === 0)) {
    return err(generatorId, loc.line, "tags must be a list of strings", file);
  }
  return { ok: true, tags: values as string[] };
}

function loadEntry(loc: YamlLoc, generatorId: string, file?: string): { ok: true; entry: GeneratorEntry; line: number } | GeneratorLoadError {
  if (loc.t !== "map") {
    return err(generatorId, loc.line, "entry must be a map", file);
  }
  const weightLoc = mapGet(loc, "weight");
  const rangeLoc = mapGet(loc, "range");
  if (mapGet(loc, "single")) {
    return err(generatorId, mapGet(loc, "single")?.line ?? loc.line, "single belongs on the generator, not an entry", file);
  }
  const outputLoc = mapGet(loc, "output");
  const output = scalar(outputLoc?.value);
  if (output !== "map" && output !== "entity" && output !== "attribute") {
    return err(generatorId, outputLoc?.line ?? loc.line, "output must be map, entity, or attribute", file);
  }
  let weight: number | undefined;
  let range: [number, number] | undefined;
  if (weightLoc && rangeLoc) {
    return err(generatorId, weightLoc.line, "entry has both weight and range", file);
  }
  if (weightLoc) {
    const value = scalar(weightLoc.value);
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      return err(generatorId, weightLoc.line, "weight must be a positive integer", file);
    }
    weight = value;
  } else if (rangeLoc) {
    const value = scalar(rangeLoc.value);
    if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "number" || typeof value[1] !== "number") {
      return err(generatorId, rangeLoc.line, "range must be [low, high]", file);
    }
    const low = value[0];
    const high = value[1];
    if (!Number.isInteger(low) || !Number.isInteger(high) || low < 1 || high < low) {
      return err(generatorId, rangeLoc.line, "range must be inclusive integers with low >= 1 and high >= low", file);
    }
    range = [low, high];
  } else {
    return err(generatorId, loc.line, "entry needs a weight or a range", file);
  }
  const kindRaw = scalar(mapGet(loc, "kind")?.value);
  let kind: string | undefined;
  if (kindRaw !== undefined && kindRaw !== null) {
    if (typeof kindRaw !== "string" || kindRaw.length === 0) {
      return err(generatorId, mapGet(loc, "kind")?.line ?? loc.line, "kind must be a string", file);
    }
    if (output === "attribute") {
      return err(generatorId, mapGet(loc, "kind")?.line ?? loc.line, "attribute entries have no kind", file);
    }
    if (output === "map" && !(MAP_KINDS as readonly string[]).includes(kindRaw)) {
      return err(generatorId, mapGet(loc, "kind")?.line ?? loc.line, `unknown map kind ${kindRaw}`, file);
    }
    if (output === "entity" && !ENTITY_KINDS.has(kindRaw)) {
      return err(generatorId, mapGet(loc, "kind")?.line ?? loc.line, `unknown entity kind ${kindRaw}`, file);
    }
    kind = kindRaw;
  }
  const valueLoc = mapGet(loc, "value");
  let value: string | undefined;
  if (output === "attribute") {
    if (!valueLoc || valueLoc.value.t === "list") {
      return err(generatorId, valueLoc?.line ?? loc.line, "value must be one string", file);
    }
    const raw = scalar(valueLoc.value);
    if (typeof raw !== "string") {
      return err(generatorId, valueLoc.line, "value must be one string", file);
    }
    value = raw;
  } else if (valueLoc) {
    return err(generatorId, valueLoc.line, "value is only for an attribute entry", file);
  }
  const tags = stringList(mapGet(loc, "tags")?.value, generatorId, file);
  if (!tags.ok) {
    return tags;
  }
  const nameRaw = scalar(mapGet(loc, "name")?.value);
  const descriptionRaw = scalar(mapGet(loc, "description")?.value);
  const promptRaw = scalar(mapGet(loc, "prompt")?.value);
  if (output === "attribute" && (typeof nameRaw !== "string" || nameRaw.length === 0)) {
    return err(generatorId, mapGet(loc, "name")?.line ?? loc.line, "name must be a string", file);
  }
  if (nameRaw !== undefined && nameRaw !== null && typeof nameRaw !== "string") {
    return err(generatorId, mapGet(loc, "name")?.line ?? loc.line, "name must be a string", file);
  }
  if (descriptionRaw !== undefined && descriptionRaw !== null && typeof descriptionRaw !== "string") {
    return err(generatorId, mapGet(loc, "description")?.line ?? loc.line, "description must be a string", file);
  }
  if (promptRaw !== undefined && promptRaw !== null && typeof promptRaw !== "string") {
    return err(generatorId, mapGet(loc, "prompt")?.line ?? loc.line, "prompt must be a string", file);
  }
  const runs = loadRuns(mapGet(loc, "run")?.value, generatorId, file);
  if (!runs.ok) {
    return runs;
  }
  for (const item of runs.runs) {
    const checked = RunSpecSchema.safeParse(item.run);
    if (!checked.success) {
      return err(generatorId, item.line, checked.error.issues.map((issue) => issue.message).join("; "), file);
    }
  }
  const entry: GeneratorEntry = {
    ...(weight !== undefined ? { weight } : {}),
    ...(range ? { range } : {}),
    output,
    ...(kind ? { kind } : {}),
    tags: tags.tags,
    name: typeof nameRaw === "string" ? nameRaw : "",
    description: typeof descriptionRaw === "string" ? descriptionRaw : "",
    prompt: typeof promptRaw === "string" ? promptRaw : "",
    ...(value !== undefined ? { value } : {}),
    run: runs.runs.map((item) => item.run),
  };
  return { ok: true, entry, line: loc.line };
}

function finishTable(
  id: string,
  license: GeneratorTable["license"],
  name: string | undefined,
  single: true | undefined,
  singleLine: number,
  entries: GeneratorEntry[],
  entryLines: number[],
  file?: string,
): { ok: true; table: GeneratorTable } | GeneratorLoadError {
  if (entries.length === 0) {
    return err(id, 1, "generator needs an entry", file);
  }
  const attribute = entries.some((entry) => entry.output === "attribute");
  const places = entries.some((entry) => entry.output !== "attribute");
  if (attribute && places) {
    const line = entryLines[entries.findIndex((entry) => entry.output === "attribute")] ?? 1;
    return err(id, line, "a table is either places or attributes", file);
  }
  if (single && !attribute) {
    return err(id, singleLine, "single is only for an attribute generator", file);
  }
  const weighted = entries.some((entry) => entry.weight !== undefined);
  const ranged = entries.some((entry) => entry.range !== undefined);
  if (weighted && ranged) {
    const line = entryLines[entries.findIndex((entry) => (weighted ? entry.range : entry.weight) !== undefined)] ?? 1;
    return err(id, line, "a table is either weighted or dice-range, not both", file);
  }
  if (ranged) {
    const spans = entries.map((entry) => entry.range ?? [0, 0]);
    for (let i = 0; i < spans.length; i += 1) {
      for (let j = i + 1; j < spans.length; j += 1) {
        const a = spans[i] ?? [0, 0];
        const b = spans[j] ?? [0, 0];
        const a0 = a[0] ?? 0;
        const a1 = a[1] ?? 0;
        const b0 = b[0] ?? 0;
        const b1 = b[1] ?? 0;
        if (a0 <= b1 && b0 <= a1) {
          return err(id, entryLines[j] ?? 1, "dice ranges overlap", file);
        }
      }
    }
  }
  const table: GeneratorTable = {
    id,
    ...(name ? { name } : {}),
    license,
    ...(single ? { single } : {}),
    mode: ranged ? "range" : "weight",
    ...(ranged ? { rangeFaces: Math.max(...entries.map((entry) => entry.range?.[1] ?? 1)) } : {}),
    entries,
  };
  return { ok: true, table };
}

/** Parse, expand compact `run` strings, and zod-validate one generator document. */
export function loadGeneratorYaml(text: string, file?: string): { ok: true; table: GeneratorTable } | GeneratorLoadError {
  const parsed = parseYaml(text);
  if (!parsed.ok) {
    const id = idFromBroken(text);
    return err(id, parsed.line, parsed.detail, file);
  }
  if (parsed.doc.t !== "map") {
    return err("", parsed.doc.line, "generator document must be a map", file);
  }
  const idLoc = mapGet(parsed.doc, "id");
  const id = scalar(idLoc?.value);
  const generatorId = typeof id === "string" ? id : "";
  if (typeof id !== "string" || !ID.test(id)) {
    return err(generatorId, idLoc?.line ?? parsed.doc.line, "id must be a dotted generator id", file);
  }
  const licenseLoc = mapGet(parsed.doc, "license");
  const license = scalar(licenseLoc?.value);
  if (typeof license !== "string" || !(GENERATOR_LICENSES as readonly string[]).includes(license)) {
    return err(generatorId, licenseLoc?.line ?? parsed.doc.line, "license must be ORC, own, or user", file);
  }
  const singleLoc = mapGet(parsed.doc, "single");
  let single: true | undefined;
  if (singleLoc) {
    if (scalar(singleLoc.value) !== true) {
      return err(generatorId, singleLoc.line, "single must be true", file);
    }
    single = true;
  }
  const nameLoc = mapGet(parsed.doc, "name");
  const nameRaw = scalar(nameLoc?.value);
  let name: string | undefined;
  if (nameRaw !== undefined && nameRaw !== null) {
    if (typeof nameRaw !== "string") {
      return err(generatorId, nameLoc?.line ?? parsed.doc.line, "name must be a string", file);
    }
    const trimmed = nameRaw.trim();
    if (trimmed.length > 0) {
      name = trimmed;
    }
  }
  const entriesLoc = mapGet(parsed.doc, "entries");
  if (!entriesLoc || entriesLoc.value.t !== "list" || entriesLoc.value.items.length === 0) {
    return err(generatorId, entriesLoc?.line ?? parsed.doc.line, "entries must be a non-empty list", file);
  }
  const entries: GeneratorEntry[] = [];
  const entryLines: number[] = [];
  for (const item of entriesLoc.value.items) {
    const loaded = loadEntry(item, generatorId, file);
    if (!loaded.ok) {
      return loaded;
    }
    entries.push(loaded.entry);
    entryLines.push(loaded.line);
  }
  return finishTable(id, license as GeneratorTable["license"], name, single, singleLoc?.line ?? 1, entries, entryLines, file);
}

function idFromBroken(text: string): string {
  for (const row of text.split(/\r?\n/)) {
    const match = row.match(/^\s*id\s*:\s*["']?([A-Za-z0-9.-]+)["']?\s*$/);
    if (match?.[1]) {
      return match[1];
    }
  }
  return "";
}

/** YAML text to canonical JSON. The runner never sees the source text. */
export function compileGeneratorYaml(text: string, file?: string): { ok: true; json: string; table: GeneratorTable } | GeneratorLoadError {
  const loaded = loadGeneratorYaml(text, file);
  if (!loaded.ok) {
    return loaded;
  }
  return { ok: true, table: loaded.table, json: JSON.stringify(loaded.table) };
}

function referencedIds(run: RunSpec): string[] {
  const ids: string[] = [];
  if (run.generator) {
    ids.push(run.generator);
  }
  if (run.pick) {
    ids.push(run.pick);
  }
  return ids;
}

/**
 * Resolve generator id references across a set of tables.
 * A missing id fails with the referencing generator and the run's source line
 * when the table was just parsed. Already-built tables report line 1.
 */
export function buildGeneratorCatalog(
  docs: readonly { text: string; file?: string }[],
): { ok: true; catalog: GeneratorCatalog } | GeneratorLoadError {
  const tables = new Map<string, GeneratorTable>();
  const lines = new Map<string, number[][]>();
  const files = new Map<string, string | undefined>();
  for (const doc of docs) {
    const loaded = loadGeneratorDocument(doc.text, doc.file);
    if (!loaded.ok) {
      return loaded;
    }
    if (tables.has(loaded.table.id)) {
      return err(loaded.table.id, loaded.idLine, `duplicate generator ${loaded.table.id}`, doc.file);
    }
    tables.set(loaded.table.id, loaded.table);
    lines.set(loaded.table.id, loaded.runLines);
    files.set(loaded.table.id, doc.file);
  }
  for (const table of tables.values()) {
    const runLines = lines.get(table.id) ?? [];
    for (let entryIndex = 0; entryIndex < table.entries.length; entryIndex += 1) {
      const entry = table.entries[entryIndex];
      if (!entry) {
        continue;
      }
      for (let runIndex = 0; runIndex < entry.run.length; runIndex += 1) {
        const run = entry.run[runIndex];
        if (!run) {
          continue;
        }
        for (const id of referencedIds(run)) {
          const line = runLines[entryIndex]?.[runIndex] ?? 1;
          if (!tables.has(id)) {
            return err(table.id, line, `unknown generator ${id}`, files.get(table.id));
          }
          const target = tables.get(id);
          if (target && isAttributeTable(target)) {
            if (run.deferred === true) {
              return err(table.id, line, "an attribute result cannot be deferred", files.get(table.id));
            }
            if (run.attach === "loose") {
              return err(table.id, line, "an attribute result cannot be loose", files.get(table.id));
            }
          }
        }
      }
    }
  }
  return { ok: true, catalog: { tables } };
}

function loadGeneratorDocument(
  text: string,
  file?: string,
): { ok: true; table: GeneratorTable; idLine: number; runLines: number[][] } | GeneratorLoadError {
  const parsed = parseYaml(text);
  if (!parsed.ok) {
    return err(idFromBroken(text), parsed.line, parsed.detail, file);
  }
  const loaded = loadGeneratorYaml(text, file);
  if (!loaded.ok) {
    return loaded;
  }
  const runLines: number[][] = [];
  if (parsed.doc.t === "map") {
    const entries = mapGet(parsed.doc, "entries");
    if (entries && entries.value.t === "list") {
      for (const item of entries.value.items) {
        const row: number[] = [];
        if (item.t === "map") {
          const run = mapGet(item, "run");
          if (run && run.value.t === "list") {
            for (const spec of run.value.items) {
              row.push(spec.line);
            }
          }
        }
        runLines.push(row);
      }
    }
  }
  const idLine = parsed.doc.t === "map" ? (mapGet(parsed.doc, "id")?.line ?? 1) : 1;
  return { ok: true, table: loaded.table, idLine, runLines };
}

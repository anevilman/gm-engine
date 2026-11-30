import { parseFormula } from "../rules/dice.ts";
import type { CountExpr, RunSpec, TagQuery } from "./types.ts";

export type RunParse = { ok: true; run: RunSpec } | { ok: false; detail: string };

const ID = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/;
const TAG = /^[A-Za-z0-9-]+$/;

function isId(token: string): boolean {
  return ID.test(token);
}

function parseCountToken(token: string): CountExpr | null {
  if (/^\d+$/.test(token)) {
    const fixed = Number(token);
    if (fixed < 1) {
      return null;
    }
    return { fixed };
  }
  if (!/d/i.test(token)) {
    return null;
  }
  const parsed = parseFormula(token);
  if (!parsed.ok) {
    return null;
  }
  return { formula: token };
}

function parseSelector(token: string): TagQuery | null {
  const match = token.match(/^(map|entity)\[([^\]]+)\]$/);
  if (!match) {
    return null;
  }
  const kind = match[1] === "entity" ? "entity" : "map";
  const tags = (match[2] ?? "").split(",").map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  if (tags.length === 0 || tags.some((tag) => !TAG.test(tag))) {
    return null;
  }
  return { kind, tags };
}

function countExpr(value: CountExpr): CountExpr {
  if (value.formula !== undefined) {
    return { formula: value.formula };
  }
  return { fixed: value.fixed ?? 1 };
}

/** Drop defaults so a compact string and the long form compare equal. */
export function canonicalRun(run: RunSpec): RunSpec {
  const out: RunSpec = {};
  if (run.deferred === true) {
    out.deferred = true;
  }
  if (run.count) {
    out.count = countExpr(run.count);
  }
  if (run.each) {
    out.each = { kind: run.each.kind, tags: [...run.each.tags] };
  }
  if (run.within) {
    out.within = { kind: run.within.kind, tags: [...run.within.tags] };
  }
  if (run.chance !== undefined) {
    out.chance = run.chance;
  }
  if (run.pick !== undefined) {
    out.pick = run.pick;
  }
  if (run.ref) {
    out.ref = { kind: run.ref.kind, tags: [...run.ref.tags] };
  }
  if (run.generator !== undefined) {
    out.generator = run.generator;
  }
  if (run.unique !== undefined) {
    out.unique = run.unique;
  }
  if (run.atMost) {
    out.atMost = countExpr(run.atMost);
  }
  if (run.atLeast) {
    out.atLeast = countExpr(run.atLeast);
  }
  if (run.attach === "loose") {
    out.attach = "loose";
    if (run.looseTags && run.looseTags.length > 0) {
      out.looseTags = [...run.looseTags];
    }
  } else if (run.attach && typeof run.attach === "object") {
    out.attach = { ancestor: run.attach.ancestor };
  }
  return out;
}

function headsOf(run: RunSpec): number {
  return [run.ref, run.pick, run.each, run.chance !== undefined ? true : undefined, run.generator].filter(
    (item) => item !== undefined,
  ).length;
}

function coherent(run: RunSpec): string | null {
  if (run.ref) {
    if (run.generator || run.pick || run.each || run.chance !== undefined || run.count) {
      return "ref stands alone";
    }
    return null;
  }
  if (run.pick) {
    if (run.generator || run.each || run.chance !== undefined || run.count) {
      return "pick stands alone";
    }
    return null;
  }
  if (run.each) {
    if (!run.generator) {
      return "each needs a generator";
    }
    if (run.chance !== undefined || run.count) {
      return "each does not take a count or a chance";
    }
    return null;
  }
  if (run.chance !== undefined) {
    if (!run.generator) {
      return "chance needs a generator";
    }
    return null;
  }
  if (!run.generator) {
    return "run needs a generator, pick, each, or ref";
  }
  if (headsOf(run) !== 1 && run.chance === undefined) {
    return "run has more than one mode";
  }
  return null;
}

function looseTagsOk(run: RunSpec): string | null {
  if (run.looseTags === undefined) {
    return null;
  }
  if (run.attach !== "loose") {
    return "looseTags requires attach loose";
  }
  if (run.looseTags.length === 0 || run.looseTags.some((tag) => !TAG.test(tag))) {
    return "looseTags must be tag names";
  }
  return null;
}

/**
 * Compact grammar:
 *   [deferred] head modifiers
 *   head = pick <id> | ref <selector> | each <selector> [within <selector>] <id>
 *        | <n>% [count] <id> | <count> <id>
 *   modifiers (any order) = unique [run|world] | at-most <count> | at-least <count>
 *        | as loose | as loose[<tag>,...] | as child | as ancestor[<tag>]
 * `as child` is the default and is omitted from the object.
 * Bare `as loose` means any placed map. `as loose[tag,...]` stores `looseTags`.
 */
export function parseRun(input: string): RunParse {
  const tokens = input.trim().split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return { ok: false, detail: "empty run" };
  }
  let i = 0;
  const run: RunSpec = {};
  if (tokens[0] === "deferred") {
    run.deferred = true;
    i += 1;
  }
  const head = tokens[i];
  if (!head) {
    return { ok: false, detail: "deferred run needs a mode" };
  }
  if (head === "pick") {
    const id = tokens[i + 1];
    if (!id || !isId(id)) {
      return { ok: false, detail: "pick needs a generator id" };
    }
    run.pick = id;
    i += 2;
  } else if (head === "ref") {
    const selector = tokens[i + 1] ? parseSelector(tokens[i + 1] ?? "") : null;
    if (!selector) {
      return { ok: false, detail: "ref needs map[tags] or entity[tags]" };
    }
    run.ref = selector;
    i += 2;
    if (tokens[i] === "within") {
      const scope = tokens[i + 1] ? parseSelector(tokens[i + 1] ?? "") : null;
      if (!scope) {
        return { ok: false, detail: "within needs map[tags] or entity[tags]" };
      }
      run.within = scope;
      i += 2;
    }
  } else if (head === "each") {
    const selector = tokens[i + 1] ? parseSelector(tokens[i + 1] ?? "") : null;
    if (!selector) {
      return { ok: false, detail: "each needs map[tags] or entity[tags]" };
    }
    run.each = selector;
    i += 2;
    if (tokens[i] === "within") {
      const scope = tokens[i + 1] ? parseSelector(tokens[i + 1] ?? "") : null;
      if (!scope) {
        return { ok: false, detail: "within needs map[tags] or entity[tags]" };
      }
      run.within = scope;
      i += 2;
    }
    const id = tokens[i];
    if (!id || !isId(id)) {
      return { ok: false, detail: "each needs a generator id" };
    }
    run.generator = id;
    i += 1;
  } else if (/^\d+%$/.test(head)) {
    const chance = Number(head.slice(0, -1));
    if (chance < 0 || chance > 100) {
      return { ok: false, detail: "chance must be 0..100" };
    }
    run.chance = chance;
    i += 1;
    const count = tokens[i] ? parseCountToken(tokens[i] ?? "") : null;
    if (count && tokens[i + 1] && isId(tokens[i + 1] ?? "")) {
      run.count = count;
      run.generator = tokens[i + 1];
      i += 2;
    } else if (tokens[i] && isId(tokens[i] ?? "")) {
      run.generator = tokens[i];
      i += 1;
    } else {
      return { ok: false, detail: "chance needs a generator id" };
    }
  } else {
    const count = parseCountToken(head);
    const id = tokens[i + 1];
    if (!count || !id || !isId(id)) {
      return { ok: false, detail: `not a run: ${input.trim()}` };
    }
    run.count = count;
    run.generator = id;
    i += 2;
  }
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === "unique") {
      const scope = tokens[i + 1];
      if (scope === "world" || scope === "run") {
        run.unique = scope;
        i += 2;
        continue;
      }
      run.unique = "run";
      i += 1;
      continue;
    }
    if (token === "at-most" || token === "at-least") {
      const count = tokens[i + 1] ? parseCountToken(tokens[i + 1] ?? "") : null;
      if (!count) {
        return { ok: false, detail: `${token} needs a count` };
      }
      if (token === "at-most") {
        run.atMost = count;
      } else {
        run.atLeast = count;
      }
      i += 2;
      continue;
    }
    if (token === "as") {
      const how = tokens[i + 1];
      if (how === "child") {
        run.attach = how;
        i += 2;
        continue;
      }
      if (how === "loose") {
        run.attach = "loose";
        i += 2;
        continue;
      }
      const loose = how?.match(/^loose\[([^\]]+)\]$/);
      if (loose?.[1]) {
        const tags = loose[1].split(",").map((tag) => tag.trim()).filter((tag) => tag.length > 0);
        if (tags.length === 0 || tags.some((tag) => !TAG.test(tag))) {
          return { ok: false, detail: "loose tags must be tag names" };
        }
        run.attach = "loose";
        run.looseTags = tags;
        i += 2;
        continue;
      }
      const ancestor = how?.match(/^ancestor\[([A-Za-z0-9-]+)\]$/);
      if (ancestor?.[1]) {
        run.attach = { ancestor: ancestor[1] };
        i += 2;
        continue;
      }
      return { ok: false, detail: "as needs loose, loose[tags], child, or ancestor[tag]" };
    }
    return { ok: false, detail: `unexpected ${token ?? ""}` };
  }
  const why = coherent(run) ?? looseTagsOk(run);
  if (why) {
    return { ok: false, detail: why };
  }
  return { ok: true, run: canonicalRun(run) };
}

function asCount(value: unknown): CountExpr | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return { fixed: value };
  }
  if (typeof value === "string") {
    return parseCountToken(value);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (typeof record["fixed"] === "number" && Number.isInteger(record["fixed"]) && record["fixed"] >= 1) {
      return { fixed: record["fixed"] };
    }
    if (typeof record["formula"] === "string") {
      return parseCountToken(record["formula"]);
    }
  }
  return null;
}

function asQuery(value: unknown): TagQuery | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record["kind"] !== "map" && record["kind"] !== "entity") {
    return null;
  }
  if (!Array.isArray(record["tags"]) || record["tags"].some((tag) => typeof tag !== "string" || !TAG.test(tag))) {
    return null;
  }
  const tags = record["tags"] as string[];
  if (tags.length === 0) {
    return null;
  }
  return { kind: record["kind"], tags };
}

/** Long form object. The result matches `parseRun` for the same run. */
export function normalizeRun(value: unknown): RunParse {
  if (typeof value === "string") {
    return parseRun(value);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, detail: "run must be a string or an object" };
  }
  const record = value as Record<string, unknown>;
  const run: RunSpec = {};
  if (record["deferred"] === true) {
    run.deferred = true;
  } else if (record["deferred"] !== undefined && record["deferred"] !== false) {
    return { ok: false, detail: "deferred must be true or false" };
  }
  if (record["count"] !== undefined) {
    const count = asCount(record["count"]);
    if (!count) {
      return { ok: false, detail: "count must be a positive integer or a dice formula" };
    }
    run.count = count;
  }
  if (record["each"] !== undefined) {
    const each = asQuery(record["each"]);
    if (!each) {
      return { ok: false, detail: "each needs kind and tags" };
    }
    run.each = each;
  }
  if (record["within"] !== undefined) {
    const within = asQuery(record["within"]);
    if (!within) {
      return { ok: false, detail: "within needs kind and tags" };
    }
    run.within = within;
  }
  if (record["chance"] !== undefined) {
    if (typeof record["chance"] !== "number" || !Number.isInteger(record["chance"]) || record["chance"] < 0 || record["chance"] > 100) {
      return { ok: false, detail: "chance must be an integer 0..100" };
    }
    run.chance = record["chance"];
  }
  if (record["pick"] !== undefined) {
    if (typeof record["pick"] !== "string" || !isId(record["pick"])) {
      return { ok: false, detail: "pick needs a generator id" };
    }
    run.pick = record["pick"];
  }
  if (record["ref"] !== undefined) {
    const ref = asQuery(record["ref"]);
    if (!ref) {
      return { ok: false, detail: "ref needs kind and tags" };
    }
    run.ref = ref;
  }
  if (record["generator"] !== undefined) {
    if (typeof record["generator"] !== "string" || !isId(record["generator"])) {
      return { ok: false, detail: "generator id is invalid" };
    }
    run.generator = record["generator"];
  }
  if (record["unique"] !== undefined) {
    if (record["unique"] === true || record["unique"] === "run") {
      run.unique = "run";
    } else if (record["unique"] === "world") {
      run.unique = "world";
    } else {
      return { ok: false, detail: "unique must be run or world" };
    }
  }
  if (record["atMost"] !== undefined) {
    const count = asCount(record["atMost"]);
    if (!count) {
      return { ok: false, detail: "atMost needs a count" };
    }
    run.atMost = count;
  }
  if (record["atLeast"] !== undefined) {
    const count = asCount(record["atLeast"]);
    if (!count) {
      return { ok: false, detail: "atLeast needs a count" };
    }
    run.atLeast = count;
  }
  if (record["looseTags"] !== undefined) {
    if (!Array.isArray(record["looseTags"]) || record["looseTags"].some((tag) => typeof tag !== "string" || !TAG.test(tag))) {
      return { ok: false, detail: "looseTags must be tag names" };
    }
    const tags = record["looseTags"] as string[];
    if (tags.length === 0) {
      return { ok: false, detail: "looseTags must be tag names" };
    }
    run.looseTags = tags;
  }
  if (record["attach"] !== undefined) {
    if (record["attach"] === "loose" || record["attach"] === "child") {
      run.attach = record["attach"];
    } else if (record["attach"] && typeof record["attach"] === "object" && !Array.isArray(record["attach"])) {
      const ancestor = (record["attach"] as { ancestor?: unknown }).ancestor;
      if (typeof ancestor !== "string" || !TAG.test(ancestor)) {
        return { ok: false, detail: "attach.ancestor needs a tag" };
      }
      run.attach = { ancestor };
    } else {
      return { ok: false, detail: "attach must be loose, child, or { ancestor }" };
    }
  }
  const allowed = new Set([
    "deferred",
    "count",
    "each",
    "within",
    "chance",
    "pick",
    "ref",
    "generator",
    "unique",
    "atMost",
    "atLeast",
    "attach",
    "looseTags",
  ]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return { ok: false, detail: `unknown run field ${key}` };
    }
  }
  const why = coherent(run) ?? looseTagsOk(run);
  if (why) {
    return { ok: false, detail: why };
  }
  return { ok: true, run: canonicalRun(run) };
}

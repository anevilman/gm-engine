import type { Modifier, RngState, RollRecord } from "../types.ts";
import { int } from "./rng.ts";

const MAX_LEN = 100;
const MAX_N = 100;
const MIN_X = 2;
const MAX_X = 1000;

export type DiceTerm =
  | { kind: "dice"; n: number; x: number; sign: 1 | -1 }
  | { kind: "mod"; value: number };

export type ParseDiceResult = { ok: true; terms: DiceTerm[]; formula: string } | { ok: false; detail: string };

function fail(detail: string): ParseDiceResult {
  return { ok: false, detail };
}

/** Own parser: `NdX`, `dX`, `+k`/`-k`, multiple terms. Whitespace tolerant. */
export function parseFormula(input: string): ParseDiceResult {
  if (input.length > MAX_LEN) {
    return fail(`formula longer than ${MAX_LEN} characters`);
  }
  const compact = input.replace(/\s+/g, "");
  if (compact.length === 0) {
    return fail("empty formula");
  }
  const terms: DiceTerm[] = [];
  let i = 0;
  let first = true;
  while (i < compact.length) {
    let sign: 1 | -1 = 1;
    const ch = compact[i];
    if (ch === "+" || ch === "-") {
      sign = ch === "-" ? -1 : 1;
      i += 1;
    } else if (!first) {
      return fail(`expected + or - at position ${i + 1}`);
    }
    first = false;
    if (i >= compact.length) {
      return fail("formula ends on a sign");
    }
    const rest = compact.slice(i);
    const dice = rest.match(/^(\d*)d(\d+)/i);
    if (dice) {
      const nRaw = dice[1] ?? "";
      const xRaw = dice[2] ?? "";
      const n = nRaw === "" ? 1 : Number(nRaw);
      const x = Number(xRaw);
      if (!Number.isInteger(n) || n < 1 || n > MAX_N) {
        return fail(`number of dice must be 1..${MAX_N}`);
      }
      if (!Number.isInteger(x) || x < MIN_X || x > MAX_X) {
        return fail(`die faces must be ${MIN_X}..${MAX_X}`);
      }
      terms.push({ kind: "dice", n, x, sign });
      i += dice[0].length;
      continue;
    }
    const num = rest.match(/^\d+/);
    if (num) {
      const value = Number(num[0]);
      if (!Number.isInteger(value)) {
        return fail("modifier is not an integer");
      }
      terms.push({ kind: "mod", value: sign * value });
      i += num[0].length;
      continue;
    }
    return fail(`unexpected '${compact[i] ?? ""}' in formula`);
  }
  if (terms.length === 0) {
    return fail("formula has no terms");
  }
  return { ok: true, terms, formula: input.trim() };
}

export function formulaAccepts(input: string): boolean {
  return parseFormula(input).ok;
}

export interface RollDiceOpts {
  double?: boolean;
  label?: string;
  extraModifiers?: Modifier[];
  dc?: number;
}

/**
 * Roll a parsed formula against `rng`. `double` doubles the total (Remaster crit:
 * roll once, then double).
 */
export function rollDice(
  rng: RngState,
  formula: string,
  opts: RollDiceOpts = {},
): { record: RollRecord; rng: RngState } | { ok: false; detail: string } {
  const parsed = parseFormula(formula);
  if (!parsed.ok) {
    return parsed;
  }
  return rollTerms(rng, parsed, opts);
}

export function rollTerms(
  rng: RngState,
  parsed: { terms: DiceTerm[]; formula: string },
  opts: RollDiceOpts = {},
): { record: RollRecord; rng: RngState } {
  const faces: number[] = [];
  const modifiers: Modifier[] = [...(opts.extraModifiers ?? [])];
  let total = 0;
  let cursor = rng;
  for (const term of parsed.terms) {
    if (term.kind === "dice") {
      for (let i = 0; i < term.n; i += 1) {
        const step = int(cursor, term.x);
        cursor = step.rng;
        faces.push(step.value);
        total += term.sign * step.value;
      }
    } else {
      total += term.value;
      if (term.value !== 0) {
        modifiers.push({
          slug: "constant",
          type: "untyped",
          selector: "all-checks",
          value: term.value,
          source: "formula",
        });
      }
    }
  }
  if (opts.double) {
    total *= 2;
  }
  const record: RollRecord = {
    formula: parsed.formula,
    faces,
    modifiers,
    total,
  };
  if (opts.label !== undefined) {
    record.label = opts.label;
  }
  if (opts.dc !== undefined) {
    record.dc = opts.dc;
  }
  return { record, rng: cursor };
}

import type { RngState } from "../types.ts";

const MASK32 = 0xffffffffn;
const MASK64 = 0xffffffffffffffffn;
const PCG_MULT = 6364136223846793005n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

function u64(value: bigint): bigint {
  return value & MASK64;
}

function parseU64(text: string): bigint {
  try {
    return u64(BigInt(text));
  } catch {
    return 0n;
  }
}

/** One PCG32 step. `value` is an unsigned 32-bit integer. */
export function next(rng: RngState): { value: number; rng: RngState } {
  const oldstate = parseU64(rng.state);
  const inc = parseU64(rng.inc) | 1n;
  const newstate = u64(oldstate * PCG_MULT + inc);
  const xorshifted = Number((((oldstate >> 18n) ^ oldstate) >> 27n) & MASK32) >>> 0;
  const rot = Number((oldstate >> 59n) & 31n);
  const value = (xorshifted >>> rot) | (xorshifted << ((32 - rot) & 31));
  return {
    value: value >>> 0,
    rng: { algo: "pcg32", state: newstate.toString(10), inc: inc.toString(10) },
  };
}

/** Unbiased integer in `1..n` (rejection sampling). */
export function int(rng: RngState, n: number): { value: number; rng: RngState } {
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`int() n must be an integer >= 1, got ${n}`);
  }
  if (n === 1) {
    return { value: 1, rng };
  }
  const range = n >>> 0;
  const threshold = 0x100000000 % range;
  let cursor = rng;
  for (;;) {
    const step = next(cursor);
    cursor = step.rng;
    if (step.value >= threshold) {
      return { value: (step.value % range) + 1, rng: cursor };
    }
  }
}

function hash64(seed: string, offset: bigint): bigint {
  let h = offset;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= BigInt(seed.charCodeAt(i));
    h = u64(h * FNV_PRIME);
  }
  return h;
}

/** Deterministic PCG32 seed from any string. */
export function seedRng(seedString: string): RngState {
  const initstate = hash64(seedString, FNV_OFFSET);
  const initseq = hash64(seedString, FNV_PRIME);
  let rng: RngState = { algo: "pcg32", state: "0", inc: (u64(initseq << 1n) | 1n).toString(10) };
  rng = next(rng).rng;
  rng = {
    algo: "pcg32",
    state: u64(parseU64(rng.state) + initstate).toString(10),
    inc: rng.inc,
  };
  return next(rng).rng;
}

import type { RngState } from "../types.ts";
import { int, seedRng } from "./rng.ts";

/** Test helper: brute-force a seed whose next rolls match the given faces. Pure. */
export function findSeed(sequence: { sides: number; face: number }[]): string {
  for (let i = 0; i < 400_000; i += 1) {
    const seed = `s${i}`;
    let rng: RngState = seedRng(seed);
    let ok = true;
    for (const step of sequence) {
      const rolled = int(rng, step.sides);
      rng = rolled.rng;
      if (rolled.value !== step.face) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return seed;
    }
  }
  throw new Error(`no seed for ${JSON.stringify(sequence)}`);
}

import { describe, expect, test } from "bun:test";
import { int, next, seedRng } from "./rng.ts";

describe("rng", () => {
  test("same seed yields the same sequence", () => {
    const a = seedRng("table-seed");
    const b = seedRng("table-seed");
    expect(a).toEqual(b);
    const seqA = [];
    const seqB = [];
    let ra = a;
    let rb = b;
    for (let i = 0; i < 20; i += 1) {
      const na = next(ra);
      const nb = next(rb);
      seqA.push(na.value);
      seqB.push(nb.value);
      ra = na.rng;
      rb = nb.rng;
    }
    expect(seqA).toEqual(seqB);
    expect(new Set(seqA).size).toBeGreaterThan(10);
  });

  test("serialization round-trips", () => {
    let rng = seedRng("round");
    rng = next(rng).rng;
    const json = JSON.parse(JSON.stringify(rng)) as typeof rng;
    expect(json).toEqual(rng);
    expect(next(json).value).toBe(next(rng).value);
  });

  test("int(1..n) stays in range and is roughly unbiased", () => {
    let rng = seedRng("dice");
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 6000; i += 1) {
      const step = int(rng, 6);
      rng = step.rng;
      expect(step.value).toBeGreaterThanOrEqual(1);
      expect(step.value).toBeLessThanOrEqual(6);
      counts[step.value - 1] = (counts[step.value - 1] ?? 0) + 1;
    }
    for (const count of counts) {
      expect(count).toBeGreaterThan(700);
      expect(count).toBeLessThan(1300);
    }
  });
});

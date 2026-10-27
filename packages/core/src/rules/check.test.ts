import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { degreeOf } from "./check.ts";

describe("degreeOf", () => {
  test("Player Core golden examples", () => {
    expect(degreeOf(25, 15, 10)).toBe("critSuccess");
    expect(degreeOf(14, 15, 10)).toBe("failure");
    expect(degreeOf(10, 15, 20)).toBe("success");
    expect(degreeOf(26, 15, 1)).toBe("success");
    expect(degreeOf(5, 15, 5)).toBe("critFailure");
  });

  test("degree bands (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: -20, max: 60 }), fc.integer({ min: 0, max: 40 }), fc.integer({ min: 2, max: 19 }), (total, dc, face) => {
        const degree = degreeOf(total, dc, face);
        if (total >= dc + 10) {
          expect(degree).toBe("critSuccess");
        } else if (total >= dc) {
          expect(degree === "success" || degree === "critSuccess").toBe(true);
        } else if (total <= dc - 10) {
          expect(degree).toBe("critFailure");
        } else {
          expect(degree === "failure" || degree === "critFailure").toBe(true);
        }
      }),
      { numRuns: 80 },
    );
  });

  test("nat 20 steps up and nat 1 steps down, clamped", () => {
    expect(degreeOf(15, 15, 20)).toBe("critSuccess");
    expect(degreeOf(40, 15, 20)).toBe("critSuccess");
    expect(degreeOf(15, 15, 1)).toBe("failure");
    expect(degreeOf(0, 15, 1)).toBe("critFailure");
  });
});

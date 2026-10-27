import { describe, expect, test } from "bun:test";
import { parseFormula, rollDice } from "./dice.ts";
import { seedRng } from "./rng.ts";

describe("dice parser", () => {
  test("accepts NdX, dX, constants, and mixed terms", () => {
    expect(parseFormula("2d6+3").ok).toBe(true);
    expect(parseFormula("d20").ok).toBe(true);
    expect(parseFormula("1d20-2").ok).toBe(true);
    expect(parseFormula("2d6+1d4+3").ok).toBe(true);
    expect(parseFormula(" 2d6 + 3 ").ok).toBe(true);
    expect(parseFormula("nope").ok).toBe(false);
    expect(parseFormula("101d6").ok).toBe(false);
    expect(parseFormula("1d1").ok).toBe(false);
    expect(parseFormula("1d1001").ok).toBe(false);
    expect(parseFormula("a".repeat(101)).ok).toBe(false);
  });

  test("faces and total match the formula, double doubles the total", () => {
    const rng = seedRng("dice-test");
    const rolled = rollDice(rng, "2d6+3");
    if ("ok" in rolled) {
      throw new Error(rolled.detail);
    }
    expect(rolled.record.faces).toHaveLength(2);
    expect(rolled.record.faces.every((face) => face >= 1 && face <= 6)).toBe(true);
    const constant = rolled.record.modifiers.reduce((sum, mod) => sum + mod.value, 0);
    expect(rolled.record.total).toBe(rolled.record.faces.reduce((sum, face) => sum + face, 0) + constant);
    const doubled = rollDice(rng, "1d6", { double: true });
    if ("ok" in doubled) {
      throw new Error(doubled.detail);
    }
    expect(doubled.record.total).toBe(doubled.record.faces[0]! * 2);
  });
});

import { describe, expect, test } from "bun:test";
import { notesLint } from "./notes-lint.ts";

describe("notes lint", () => {
  test("rejects stat-like numbers and leaves ordinary prose", () => {
    expect(notesLint("HP 12 and AC 15, then DC 20.")).toEqual([
      'notes contain a stat-like number: "HP 12"',
      'notes contain a stat-like number: "AC 15"',
      'notes contain a stat-like number: "DC 20"',
    ]);
    expect(notesLint("12 HP, 15 ac")).toHaveLength(2);
    expect(notesLint("deals 12 damage at level 3 with 1d8 and +7 to hit")).toHaveLength(4);
    expect(notesLint("A quiet gate. The level path smells of tar.")).toEqual([]);
  });
});

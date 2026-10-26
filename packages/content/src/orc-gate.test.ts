import { describe, expect, test } from "bun:test";
import { orcImportGate } from "./orc-gate.ts";

describe("orcImportGate", () => {
  test("drops an OGL document", () => {
    const result = orcImportGate({
      name: "Legacy Goblin",
      system: { publication: { license: "OGL", remaster: false } },
    });
    expect(result.accept).toBe(false);
    if (!result.accept) {
      expect(result.reasons.some((reason) => reason.includes("OGL"))).toBe(true);
    }
  });

  test("drops a document with no publication", () => {
    const result = orcImportGate({ name: "Unknown", system: {} });
    expect(result.accept).toBe(false);
  });

  test("drops ORC with remaster not true", () => {
    const result = orcImportGate({
      system: { publication: { license: "ORC", remaster: false } },
    });
    expect(result.accept).toBe(false);
    if (!result.accept) {
      expect(result.reasons.some((reason) => reason.includes("remaster"))).toBe(true);
    }
  });

  test("accepts an ORC remaster item (system.publication)", () => {
    const result = orcImportGate({
      name: "Strike",
      system: { publication: { license: "ORC", remaster: true } },
    });
    expect(result).toEqual({ accept: true });
  });

  test("accepts an ORC remaster actor (system.details.publication)", () => {
    const result = orcImportGate({
      name: "Goblin Warrior",
      type: "npc",
      system: { details: { publication: { license: "ORC", remaster: true } } },
    });
    expect(result).toEqual({ accept: true });
  });
});

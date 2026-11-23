import { describe, expect, test } from "bun:test";
import { iwrOf, iwrText } from "./creature.ts";
import type { Entity } from "./model.ts";

function creature(): Entity {
  return {
    id: "ent_sk",
    name: "Skeleton",
    kind: "creature",
    location: { kind: "map", mapId: "world" },
    notes: { public: "", gm: "" },
    pins: [],
    controller: { kind: "gm" },
    fields: {
      ac: 16,
      hp: { current: 4, temp: 0, max: 4 },
      effects: [
        {
          id: "eff_iwr",
          slug: "iwr",
          hooks: [
            { kind: "iwr", iwr: "immunity", type: "poison" },
            { kind: "iwr", iwr: "weakness", type: "bludgeoning", value: 2 },
            { kind: "iwr", iwr: "resistance", type: "slashing", value: 5, exceptions: ["magic"] },
            { kind: "modifier" },
          ],
        },
      ],
    },
  };
}

describe("iwr text", () => {
  test("reads immunity, weakness, and resistance from effect hooks", () => {
    const entity = creature();
    expect(iwrOf(entity)).toEqual([
      { iwr: "immunity", type: "poison" },
      { iwr: "weakness", type: "bludgeoning", value: 2 },
      { iwr: "resistance", type: "slashing", value: 5, exceptions: ["magic"] },
    ]);
    expect(iwrText(entity)).toBe("immune poison; weak bludgeoning 2; resist slashing 5 except magic");
  });
});

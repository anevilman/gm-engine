import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { loreStrip } from "./lore-strip.ts";

describe("loreStrip", () => {
  test("drops publicNotes, blurb, description, and img", () => {
    const doc = {
      name: "Goblin Warrior",
      img: "systems/example/art.png",
      system: {
        details: {
          publicNotes: "<p>Setting lore.</p>",
          blurb: "A named villain from a setting.",
          level: { value: 1 },
        },
        description: { value: "<p>Flavor HTML</p>" },
        attributes: { hp: { value: 17 } },
      },
    };
    const stripped = loreStrip(doc) as {
      name: string;
      img?: unknown;
      system: {
        details: { publicNotes?: unknown; blurb?: unknown; level: { value: number } };
        description?: unknown;
        attributes: { hp: { value: number } };
      };
    };
    expect(stripped.name).toBe("Goblin Warrior");
    expect(stripped.img).toBeUndefined();
    expect(stripped.system.details.publicNotes).toBeUndefined();
    expect(stripped.system.details.blurb).toBeUndefined();
    expect(stripped.system.description).toBeUndefined();
    expect(stripped.system.details.level.value).toBe(1);
    expect(stripped.system.attributes.hp.value).toBe(17);
  });

  test("is idempotent (property)", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const once = loreStrip(value);
        const twice = loreStrip(once);
        expect(twice).toEqual(once);
      }),
      { numRuns: 50 },
    );
  });
});

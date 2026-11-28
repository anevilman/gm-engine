import { describe, expect, test } from "bun:test";
import { buildGeneratorCatalog, compileGeneratorYaml, loadGeneratorYaml } from "./load.ts";

function fail(text: string) {
  const loaded = loadGeneratorYaml(text, "inline.yaml");
  expect(loaded.ok).toBe(false);
  if (loaded.ok) {
    throw new Error("expected a load error");
  }
  return loaded;
}

describe("generator load", () => {
  test("a bad run string reports the generator id and the source line", () => {
    const error = fail(`id: fixture.bad
license: own
entries:
  - weight: 1
    output: map
    name: Bad
    run:
      - not a run
`);
    expect(error.generatorId).toBe("fixture.bad");
    expect(error.line).toBe(8);
    expect(error.detail.length).toBeGreaterThan(0);
  });

  test("a YAML syntax error reports the id and the line", () => {
    const error = fail(`id: fixture.bad
license: own
entries: [
`);
    expect(error.generatorId).toBe("fixture.bad");
    expect(error.line).toBeGreaterThan(0);
    expect(error.detail.length).toBeGreaterThan(0);
  });

  test("a missing license names the generator", () => {
    const error = fail(`id: fixture.bad
entries:
  - weight: 1
    output: map
    name: Bad
`);
    expect(error.generatorId).toBe("fixture.bad");
    expect(error.detail).toContain("license");
  });

  test("an unknown generator id names the referrer and the run line", () => {
    const built = buildGeneratorCatalog([
      {
        file: "inline.yaml",
        text: `id: fixture.bad
license: own
entries:
  - weight: 1
    output: map
    name: Bad
    run:
      - 1 fixture.missing
`,
      },
    ]);
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(built.generatorId).toBe("fixture.bad");
      expect(built.line).toBe(8);
      expect(built.detail).toContain("fixture.missing");
      expect(built.file).toBe("inline.yaml");
    }
  });

  test("mixed weight and range is a load error", () => {
    const error = fail(`id: fixture.bad
license: own
entries:
  - weight: 1
    output: map
    name: A
  - range: [1, 2]
    output: map
    name: B
`);
    expect(error.generatorId).toBe("fixture.bad");
    expect(error.detail).toContain("weighted");
  });

  test("overlapping ranges are a load error", () => {
    const error = fail(`id: fixture.bad
license: own
entries:
  - range: [1, 10]
    output: map
    name: A
  - range: [10, 20]
    output: map
    name: B
`);
    expect(error.generatorId).toBe("fixture.bad");
    expect(error.detail).toContain("overlap");
  });

  test("compile JSON round-trips the validated table", () => {
    const text = `id: fixture.pocket
license: own
entries:
  - weight: 1
    output: map
    kind: site
    tags: [site]
    name: Pocket
    run:
      - 1d2 fixture.site
`;
    const compiled = compileGeneratorYaml(text, "pocket.yaml");
    expect(compiled.ok).toBe(true);
    if (compiled.ok) {
      expect(JSON.parse(compiled.json)).toEqual(compiled.table);
      expect(compiled.table.entries[0]?.run[0]).toEqual({ count: { formula: "1d2" }, generator: "fixture.site" });
    }
  });
});

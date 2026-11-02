import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { discoverFiles, renderRegistry } from "../../../scripts/gen-registry.ts";
import nestedActivity from "./__fixtures__/registry/deep/nested/fixture.activity.ts";
import duplicateActivity from "./__fixtures__/registry/other/duplicate.activity.ts";
import nested from "./__fixtures__/registry/deep/nested/fixture.step.ts";
import duplicate from "./__fixtures__/registry/other/duplicate.step.ts";
import { activityRegistry, commandRegistry, stepRegistry } from "./registry.generated.ts";
import { buildRegistry } from "./registry.ts";
import { ACTIVITY_KINDS, COMMAND_KINDS, STEP_KINDS } from "./types.ts";

const fixtureRoot = fileURLToPath(new URL("./__fixtures__/registry/", import.meta.url));
const srcRoot = fileURLToPath(new URL("./", import.meta.url));

describe("registry", () => {
  test("a nested fixture file is discovered and registers by kind", async () => {
    const files = await discoverFiles(fixtureRoot);
    expect(files.map((file) => file.rel)).toContain("deep/nested/fixture.step.ts");
    expect(files.map((file) => file.rel)).toContain("deep/nested/fixture.activity.ts");
    const registry = buildRegistry([{ def: nested, source: "deep/nested/fixture.step.ts" }], ["fixture-kind"]);
    expect(registry.get("fixture-kind")?.kind).toBe("fixture-kind");
    const activities = buildRegistry(
      [{ def: nestedActivity, source: "deep/nested/fixture.activity.ts" }],
      ["fixture-activity"],
    );
    expect(String(activities.get("fixture-activity")?.kind)).toBe("fixture-activity");
  });

  test("duplicate kind names both files", () => {
    expect(() =>
      buildRegistry(
        [
          { def: nested, source: "deep/nested/fixture.step.ts" },
          { def: duplicate, source: "other/duplicate.step.ts" },
        ],
        ["fixture-kind"],
      ),
    ).toThrow('duplicate kind "fixture-kind" in deep/nested/fixture.step.ts and other/duplicate.step.ts');
    expect(() =>
      buildRegistry(
        [
          { def: nestedActivity, source: "deep/nested/fixture.activity.ts" },
          { def: duplicateActivity, source: "other/duplicate.activity.ts" },
        ],
        ["fixture-activity"],
      ),
    ).toThrow('duplicate kind "fixture-activity" in deep/nested/fixture.activity.ts and other/duplicate.activity.ts');
  });

  test("unknown activity kind names the file", () => {
    const known = { kind: "fixture-activity", run: () => ({ done: true as const }) };
    const unknown = { kind: "no-such-activity", run: () => ({ done: true as const }) };
    expect(() =>
      buildRegistry(
        [
          { def: known, source: "deep/nested/fixture.activity.ts" },
          { def: unknown, source: "rules/activities/no-such-activity.activity.ts" },
        ],
        ["fixture-activity"],
      ),
    ).toThrow('unknown kind "no-such-activity" in rules/activities/no-such-activity.activity.ts');
  });

  test("missing handler and unknown kind throw", () => {
    expect(() => buildRegistry([], ["attackRoll"])).toThrow('missing handler for kind "attackRoll"');
    expect(() => buildRegistry([], ["strike"])).toThrow('missing handler for kind "strike"');
    expect(() =>
      buildRegistry(
        [
          { def: { kind: "attackRoll", run: nested.run, output: nested.output }, source: "attackRoll.step.ts" },
          { def: nested, source: "deep/nested/fixture.step.ts" },
        ],
        ["attackRoll"],
      ),
    ).toThrow('unknown kind "fixture-kind" in deep/nested/fixture.step.ts');
  });

  test("the committed registry is fresh and ignores fixtures", async () => {
    const files = await discoverFiles(srcRoot);
    expect(files.some((file) => file.rel.includes("__fixtures__"))).toBe(false);
    const committed = readFileSync(fileURLToPath(new URL("./registry.generated.ts", import.meta.url)), "utf8");
    expect(renderRegistry(files)).toBe(committed.replace(/\r\n/g, "\n"));
  });

  test("every step kind and every command kind has one handler", () => {
    expect(stepRegistry.size).toBe(STEP_KINDS.length);
    for (const kind of STEP_KINDS) {
      expect(stepRegistry.get(kind)?.kind).toBe(kind);
    }
    expect(commandRegistry.size).toBe(COMMAND_KINDS.length);
    for (const kind of COMMAND_KINDS) {
      expect(commandRegistry.get(kind)?.kind).toBe(kind);
    }
    expect(activityRegistry.size).toBe(ACTIVITY_KINDS.length);
    for (const kind of ACTIVITY_KINDS) {
      expect(activityRegistry.get(kind)?.kind).toBe(kind);
    }
  });
});

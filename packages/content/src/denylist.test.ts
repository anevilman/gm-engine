import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDenylist, parseAllowlist, parseTermFile } from "./denylist.ts";
import denylistText from "../reserved-denylist.txt" with { type: "text" };
import allowlistText from "../reserved-allowlist.txt" with { type: "text" };

describe("denylist", () => {
  test("parses terms and ignores comments", () => {
    const terms = parseTermFile("# comment\nAbsalom\n\n  Desna  \n");
    expect(terms).toEqual(["Absalom", "Desna"]);
  });

  test("parses allowlist reasons", () => {
    const allow = parseAllowlist("goblin\tgeneric creature name\n# skip\n");
    expect(allow.get("goblin")).toBe("generic creature name");
  });

  test("a planted denylisted string fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-denylist-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "plant.json"), JSON.stringify({ name: "Absalom Guard" }));
    const report = checkDenylist({
      dataDir: dir,
      denylistText,
      allowlistText,
    });
    expect(report.ok).toBe(false);
    expect(report.hits.some((hit) => hit.term === "Absalom")).toBe(true);
  });

  test("allow-listed terms do not fail", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-denylist-allow-"));
    writeFileSync(join(dir, "plant.json"), JSON.stringify({ name: "Absalom Guard" }));
    const report = checkDenylist({
      dataDir: dir,
      denylistText,
      allowlistText: "Absalom\tfixture for unit test\n",
    });
    expect(report.ok).toBe(true);
  });

  test("empty generated data directory passes", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-denylist-empty-"));
    const report = checkDenylist({
      dataDir: dir,
      denylistText,
      allowlistText,
    });
    expect(report.ok).toBe(true);
  });
});

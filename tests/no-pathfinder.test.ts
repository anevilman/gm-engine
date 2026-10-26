import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const needle = "path" + "finder";

const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".html", ".css", ".mjs", ".cjs"]);

function walk(dir: string, acc: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, acc);
    } else {
      acc.push(full);
    }
  }
}

describe("branding", () => {
  test("package names do not contain the forbidden mark", () => {
    const packages = [join(repoRoot, "package.json")];
    walk(join(repoRoot, "packages"), packages);
    for (const file of packages) {
      if (!file.endsWith("package.json")) {
        continue;
      }
      const pkg = JSON.parse(readFileSync(file, "utf8")) as { name?: string };
      const name = pkg.name ?? "";
      expect(name.toLowerCase().includes(needle)).toBe(false);
    }
  });

  test("web and server source/HTML do not contain the forbidden mark", () => {
    const files: string[] = [];
    walk(join(repoRoot, "packages/web"), files);
    walk(join(repoRoot, "packages/server"), files);
    const hits: string[] = [];
    for (const file of files) {
      const ext = file.slice(file.lastIndexOf("."));
      if (!SOURCE_EXT.has(ext)) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      if (text.toLowerCase().includes(needle)) {
        hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });
});

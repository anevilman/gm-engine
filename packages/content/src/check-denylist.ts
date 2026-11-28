import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkDenylistPaths } from "./denylist.ts";

function findRepoRoot(start: string): string {
  let dir = start;
  while (true) {
    if (existsSync(join(dir, "AGENTS.md")) && existsSync(join(dir, "packages"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("repo root not found");
    }
    dir = parent;
  }
}

function main(): void {
  const root = findRepoRoot(import.meta.dir);
  const report = checkDenylistPaths({
    dataDir: join(root, "packages/content/data"),
    extraDirs: [join(root, "packages/content/generators"), join(root, "packages/core/src/__fixtures__/generators")],
    denylistPath: join(root, "packages/content/reserved-denylist.txt"),
    allowlistPath: join(root, "packages/content/reserved-allowlist.txt"),
  });
  if (!report.ok) {
    for (const hit of report.hits) {
      console.error(`denylist hit: ${hit.term} in ${hit.file}:${hit.line}`);
    }
    process.exit(1);
  }
  console.log("denylist check passed");
}

if (import.meta.main) {
  main();
}

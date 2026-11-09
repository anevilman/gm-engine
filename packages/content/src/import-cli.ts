import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { importFoundryTree, readCatalog, repoPaths, writeImport } from "./import-foundry.ts";

function findRepoRoot(start: string): string {
  let dir = start;
  while (true) {
    try {
      if (readFileSync(join(dir, "AGENTS.md"), "utf8").includes("gm-engine")) {
        return dir;
      }
    } catch {
      // keep walking
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("repo root not found");
    }
    dir = parent;
  }
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  return process.argv[index + 1];
}

const foundry = arg("--foundry");
if (!foundry) {
  console.error("usage: bun run --filter @gm-engine/content import -- --foundry <path>");
  process.exit(1);
}

const root = findRepoRoot(import.meta.dir);
const foundryCommit = execSync("git rev-parse HEAD", { cwd: foundry, encoding: "utf8" }).trim();
const paths = repoPaths(root);
const result = importFoundryTree(foundry, {
  foundryCommit,
  denylistText: readFileSync(join(root, "packages/content/reserved-denylist.txt"), "utf8"),
  allowlistText: readFileSync(join(root, "packages/content/reserved-allowlist.txt"), "utf8"),
  existing: readCatalog(paths.catalogPath),
});
writeImport(result, paths);
console.log(`imported ${result.catalog.templates.length} template version(s) at ${foundryCommit}`);
console.log(`skipped ${result.report.skipped.length}; unmapped ${result.report.unmappedRuleElements.length}; ignored ${result.report.ignored.length}`);

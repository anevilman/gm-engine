import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readCatalog, renderScuttleActivity, repoPaths } from "./import-foundry.ts";

function findRepoRoot(start: string): string {
  let dir = start;
  while (true) {
    try {
      readFileSync(join(dir, "AGENTS.md"), "utf8");
      return dir;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) {
        throw new Error("repo root not found");
      }
      dir = parent;
    }
  }
}

const root = findRepoRoot(import.meta.dir);
const paths = repoPaths(root);
const catalog = readCatalog(paths.catalogPath);
if (!catalog) {
  console.error("missing packages/content/data/templates.json");
  process.exit(1);
}
if (!/^[0-9a-f]{40}$/.test(catalog.foundryCommit)) {
  console.error("templates.json foundryCommit is not a 40-character hash");
  process.exit(1);
}
const goblin = catalog.templates.find((row) => row.id === "goblin-warrior");
if (!goblin || goblin.source.foundryCommit !== catalog.foundryCommit || goblin.source.license !== "ORC") {
  console.error("goblin-warrior template is missing its ORC source");
  process.exit(1);
}
const data = goblin.data;
const hp = data["hp"] as { max?: number } | undefined;
if (data["level"] !== -1 || data["ac"] !== 16 || hp?.max !== 6) {
  console.error("goblin-warrior template numbers drifted");
  process.exit(1);
}
const skeleton = catalog.templates.find((row) => row.id === "skeleton-guard");
const skeletonHp = skeleton?.data["hp"] as { max?: number } | undefined;
const skeletonEffects = skeleton?.data["effects"] as { hooks?: { kind?: string; iwr?: string; type?: string; value?: number }[] }[] | undefined;
const skeletonHooks = skeletonEffects?.flatMap((effect) => effect.hooks ?? []) ?? [];
const slashingResist = skeletonHooks.some(
  (hook) => hook.kind === "iwr" && hook.iwr === "resistance" && hook.type === "slashing" && hook.value === 5,
);
if (!skeleton || skeleton.source.license !== "ORC" || skeletonHp?.max !== 4 || !slashingResist) {
  console.error("skeleton-guard template is missing its ORC slashing resistance hook");
  process.exit(1);
}
const expected = renderScuttleActivity("goblin-scuttle");
const actual = readFileSync(paths.activityPath, "utf8");
if (actual !== expected) {
  console.error("generated goblin-scuttle.activity.ts does not match the importer");
  process.exit(1);
}
console.log("import check passed");

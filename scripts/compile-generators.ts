import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileGeneratorYaml } from "../packages/core/src/generators/load.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: bun scripts/compile-generators.ts <dir>");
  process.exit(1);
}
let failed = false;
for (const name of readdirSync(dir)) {
  if (!name.endsWith(".yaml") && !name.endsWith(".yml")) {
    continue;
  }
  const text = readFileSync(join(dir, name), "utf8");
  const compiled = compileGeneratorYaml(text, name);
  if (!compiled.ok) {
    console.error(`${compiled.file ?? name}:${compiled.line}: ${compiled.generatorId}: ${compiled.detail}`);
    failed = true;
    continue;
  }
  writeFileSync(join(dir, name.replace(/\.ya?ml$/, ".json")), `${compiled.json}\n`);
}
if (failed) {
  process.exit(1);
}

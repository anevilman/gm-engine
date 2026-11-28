import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "../packages/content/generators");
const out = join(dir, "embedded.json");

const docs = readdirSync(dir)
  .filter((name) => name.endsWith(".yaml") || name.endsWith(".yml"))
  .sort()
  .map((file) => ({ file, text: readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n") }));

const json = `${JSON.stringify(docs, null, 2)}\n`;
if (process.argv.includes("--check")) {
  const current = readFileSync(out, "utf8");
  if (current !== json) {
    console.error("packages/content/generators/embedded.json is stale; run bun run gen:generators");
    process.exit(1);
  }
} else {
  writeFileSync(out, json);
}

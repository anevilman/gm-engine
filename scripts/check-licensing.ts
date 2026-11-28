import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const ORC_NOTICE =
  "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067 and available online at various locations. All warranties are disclaimed as set forth therein.";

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

function mustContain(label: string, haystack: string, needle: string): string[] {
  if (!haystack.includes(needle)) {
    return [`${label} is missing: ${needle}`];
  }
  return [];
}

// YAML `license:` (real newlines, or the `\n` escapes inside embedded.json) or a JSON "license" field.
const LICENSE_FIELD = /(?:^|\n|\\n)\s*license\s*:\s*["']?(ORC|own|user)["']?\s*(?:\n|\\n|$)|"license"\s*:\s*"(ORC|own|user)"/;

function walkContent(dir: string, acc: string[]): void {
  if (!existsSync(dir)) {
    return;
  }
  for (const name of readdirSync(dir)) {
    if (name === ".gitkeep") {
      continue;
    }
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walkContent(full, acc);
      continue;
    }
    if (name.endsWith(".yaml") || name.endsWith(".yml") || name.endsWith(".json")) {
      acc.push(full);
    }
  }
}

function generatorLicenses(dir: string): string[] {
  const files: string[] = [];
  walkContent(dir, files);
  const errors: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!LICENSE_FIELD.test(text)) {
      errors.push(`${file} needs license ORC, own, or user`);
    }
  }
  return errors;
}

function main(): void {
  const root = findRepoRoot(import.meta.dir);
  const errors: string[] = [];
  for (const file of ["NOTICE", "LICENSE", "LICENSE-CONTENT"]) {
    if (!existsSync(join(root, file))) {
      errors.push(`missing ${file}`);
    }
  }
  const notice = readFileSync(join(root, "NOTICE"), "utf8");
  const licenseContent = readFileSync(join(root, "LICENSE-CONTENT"), "utf8");
  const license = readFileSync(join(root, "LICENSE"), "utf8");

  errors.push(...mustContain("NOTICE", notice, ORC_NOTICE));
  errors.push(...mustContain("NOTICE", notice, "Player Core"));
  errors.push(...mustContain("NOTICE", notice, "GM Core"));
  errors.push(...mustContain("NOTICE", notice, "Monster Core"));
  errors.push(...mustContain("NOTICE", notice, "Paizo Inc."));
  errors.push(...mustContain("NOTICE", notice, "gm-engine ©"));
  errors.push(...mustContain("NOTICE", notice, "Reserved Material"));
  errors.push(...mustContain("NOTICE", notice, "Apache"));
  errors.push(...mustContain("NOTICE", notice, "foundryvtt/pf2e"));
  errors.push(...mustContain("LICENSE-CONTENT", licenseContent, "TX 9-307-067"));
  errors.push(...mustContain("LICENSE-CONTENT", licenseContent, ORC_NOTICE));
  errors.push(...mustContain("LICENSE", license, "all rights are reserved"));
  for (const dir of [
    join(root, "packages/content/generators"),
    join(root, "packages/core/src/__fixtures__/generators"),
  ]) {
    errors.push(...generatorLicenses(dir));
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(err);
    }
    process.exit(1);
  }
  console.log("licensing check passed");
}

main();

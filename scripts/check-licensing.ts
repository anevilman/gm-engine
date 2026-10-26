import { existsSync, readFileSync } from "node:fs";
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

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(err);
    }
    process.exit(1);
  }
  console.log("licensing check passed");
}

main();

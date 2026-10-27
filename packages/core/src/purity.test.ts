import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const BANNED = [/Math\.random/, /Date\.now/, /bun:sqlite/, /node:fs/, /node:sqlite/, /@gm-engine\/store/, /@gm-engine\/server/];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...sources(full));
      continue;
    }
    if (name.endsWith(".ts") && !name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("core purity", () => {
  test("non-test sources do not do I/O, Math.random, or Date.now", () => {
    const hits: string[] = [];
    for (const file of sources(import.meta.dir)) {
      const text = readFileSync(file, "utf8");
      for (const pattern of BANNED) {
        if (pattern.test(text)) {
          hits.push(`${file} ${pattern.source}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});

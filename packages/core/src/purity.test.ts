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
      if (file.includes("__fixtures__")) {
        continue;
      }
      const text = readFileSync(file, "utf8");
      for (const pattern of BANNED) {
        if (pattern.test(text)) {
          hits.push(`${file} ${pattern.source}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  test("activity files do not use Math.random, Date, or store access", () => {
    const hits: string[] = [];
    const extra = [/Math\.random/, /\bDate\b/, /setTimeout/, /setInterval/, /from ["']bun:/, /from ["']node:/];
    for (const file of sources(join(import.meta.dir, "rules/activities"))) {
      const text = readFileSync(file, "utf8");
      for (const pattern of extra) {
        if (pattern.test(text)) {
          hits.push(`${file} ${pattern.source}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  test("eslint reports purity errors on a bad activity fixture", async () => {
    const proc = Bun.spawn(["bunx", "eslint", "packages/core/src/__fixtures__/purity/bad.activity.ts", "--no-ignore"], {
      cwd: join(import.meta.dir, "../../.."),
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    const err = await new Response(proc.stderr).text();
    await proc.exited;
    const text = out + err;
    expect(proc.exitCode).not.toBe(0);
    expect(text).toMatch(/module-level let/);
    expect(text).toMatch(/activity code is pure/);
    expect(text).toMatch(/must not import the store or server/);
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "bun:test";

/**
 * Core infrastructure must not branch on a rule, condition, activity, item,
 * label, trait, or slug by name. Behavior lives in hook data, rules/core,
 * and activity or step definitions. This scan is the cheap guard for that rule.
 *
 * The allowlist is empty. Participation is a `tag` hook read by `hasTag`.
 * Chat lines for knock out and dying are the step's `line` param.
 * `rules/core`, activity files, condition steps (`die`, `knockOut`, `startDying`),
 * tests, and fixtures are outside this scan. The quick bar
 * (`packages/web/src/components/BottomBar.tsx`) is inside it:
 * its labels come from `legalCommands`, and the activity kinds it still names
 * are the dedicated controls (strike, stride, step, crawl, stand, power attack, end turn).
 */
const ALLOW: { file: string; includes: string; why: string }[] = [];

const PATTERNS: { name: string; re: RegExp }[] = [
  { name: "prone", re: /\bprone\b/i },
  { name: "dying", re: /\bdying\b/i },
  { name: "unconscious", re: /\bunconscious\b/i },
  { name: "wounded", re: /\bwounded\b/i },
  { name: "off-guard", re: /\boff-guard\b/i },
  { name: "frightened", re: /\bfrightened\b/i },
  { name: "doomed", re: /\bdoomed\b/i },
  { name: "dead", re: /\bdead\b/i },
  { name: "raised", re: /\braised\b/i },
  { name: "shield block", re: /shield block/i },
  { name: "shield-block", re: /\bshield-block\b/i },
  { name: "raise-a-shield", re: /\braise-a-shield\b/i },
];

const root = join(import.meta.dir, "..", "..", "..", "..");

function posix(path: string): string {
  return relative(root, path).split("\\").join("/");
}

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      out.push(...walkTs(path));
      continue;
    }
    if (!name.endsWith(".ts") && !name.endsWith(".tsx")) {
      continue;
    }
    if (name.endsWith(".test.ts") || name.endsWith(".test.tsx")) {
      continue;
    }
    out.push(posix(path));
  }
  return out;
}

function scannedFiles(): string[] {
  const listed = [
    "packages/core/src/execute.ts",
    "packages/core/src/legal.ts",
    "packages/core/src/location.ts",
    "packages/core/src/trace.ts",
    "packages/core/src/protocol.ts",
    "packages/core/src/rules/runner.ts",
    "packages/core/src/rules/runner-ops.ts",
    "packages/core/src/rules/runner-types.ts",
    "packages/core/src/rules/process-entry.ts",
    "packages/core/src/rules/hooks.ts",
    "packages/core/src/rules/effects.ts",
    "packages/core/src/rules/effective.ts",
    "packages/core/src/rules/step-builders.ts",
    "packages/core/src/rules/steps/applyDamage.step.ts",
    "packages/core/src/rules/steps/applyImmunity.step.ts",
    "packages/core/src/rules/steps/applyWeakness.step.ts",
    "packages/core/src/rules/steps/applyResistance.step.ts",
    "packages/core/src/rules/steps/applyShieldBlock.step.ts",
    "packages/core/src/rules/steps/move.step.ts",
    "packages/core/src/rules/steps/startActivity.step.ts",
    "packages/core/src/rules/steps/adjustActivity.step.ts",
    "packages/web/src/model.ts",
    "packages/web/src/creature.ts",
    "packages/web/src/projection.ts",
    "packages/web/src/App.tsx",
    "packages/web/src/components/BottomBar.tsx",
    "packages/web/src/components/SelectedPanel.tsx",
  ];
  return [
    ...listed,
    ...walkTs(join(root, "packages/core/src/rules/hooks")),
    ...walkTs(join(root, "packages/core/src/rules/before")),
    ...walkTs(join(root, "packages/core/src/generators")),
    ...walkTs(join(root, "packages/store/src")),
    ...walkTs(join(root, "packages/server/src")),
  ];
}

describe("core infrastructure has no content names", () => {
  test("known condition and content slugs stay out of the engine scan, except the allowlist", () => {
    const hits: string[] = [];
    for (const file of scannedFiles()) {
      const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        for (const pattern of PATTERNS) {
          if (!pattern.re.test(line)) {
            continue;
          }
          const allowed = ALLOW.some((entry) => entry.file === file && line.includes(entry.includes));
          if (!allowed) {
            hits.push(`${file}:${index + 1} ${pattern.name}: ${line.trim()}`);
          }
        }
      });
    }
    expect(hits).toEqual([]);
  });
});

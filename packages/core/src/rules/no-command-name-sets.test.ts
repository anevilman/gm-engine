import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { COMMAND_KINDS } from "../types.ts";

/**
 * `policy.ts` and the dispatcher (`execute.ts`) look permissions up from the
 * row. A Set, array, or switch of command-kind literals is a hardcoded
 * command-name special case and fails this scan. The permissions object uses
 * identifier keys, so the table itself is not a hit.
 */
const FILES = ["packages/core/src/policy.ts", "packages/core/src/execute.ts"];

const kinds = new Set<string>(COMMAND_KINDS);

type Frame = { kind: "array" | "object" | "paren" | "switch"; strings: string[] };

/** Quoted command kinds that appear in an array, a Set's array, or a switch. */
function commandKindContainers(source: string): string[] {
  const hits: string[] = [];
  const frames: Frame[] = [];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const c = source[i]!;
    if (c === "/" && source[i + 1] === "/") {
      const next = source.indexOf("\n", i);
      i = next < 0 ? n : next;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const quote = c;
      i += 1;
      let value = "";
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          value += source[i + 1] ?? "";
          i += 2;
          continue;
        }
        value += source[i];
        i += 1;
      }
      i += 1;
      const top = frames[frames.length - 1];
      if (top && (top.kind === "array" || top.kind === "switch")) {
        top.strings.push(value);
      }
      continue;
    }
    if (c === "`") {
      i += 1;
      let depth = 0;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "`" && depth === 0) {
          i += 1;
          break;
        }
        if (source[i] === "$" && source[i + 1] === "{") {
          depth += 1;
          i += 2;
          continue;
        }
        if (source[i] === "}" && depth > 0) {
          depth -= 1;
        }
        i += 1;
      }
      continue;
    }
    if (c === "[") {
      frames.push({ kind: "array", strings: [] });
      i += 1;
      continue;
    }
    if (c === "]") {
      const frame = frames.pop();
      if (frame?.kind === "array") {
        const found = frame.strings.filter((item) => kinds.has(item));
        if (found.length > 0) {
          hits.push(`array: ${found.join(", ")}`);
        }
      }
      i += 1;
      continue;
    }
    if (c === "(") {
      frames.push({ kind: "paren", strings: [] });
      i += 1;
      continue;
    }
    if (c === ")") {
      frames.pop();
      i += 1;
      continue;
    }
    if (c === "{") {
      frames.push({ kind: lookbehindSwitch(source, i) ? "switch" : "object", strings: [] });
      i += 1;
      continue;
    }
    if (c === "}") {
      const frame = frames.pop();
      if (frame?.kind === "switch") {
        const found = frame.strings.filter((item) => kinds.has(item));
        if (found.length > 0) {
          hits.push(`switch: ${found.join(", ")}`);
        }
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return hits;
}

function lookbehindSwitch(source: string, braceAt: number): boolean {
  let j = braceAt - 1;
  while (j >= 0 && /\s/.test(source[j]!)) {
    j -= 1;
  }
  if (source[j] !== ")") {
    return false;
  }
  let depth = 0;
  for (; j >= 0; j -= 1) {
    if (source[j] === ")") {
      depth += 1;
    } else if (source[j] === "(") {
      depth -= 1;
      if (depth === 0) {
        j -= 1;
        break;
      }
    }
  }
  while (j >= 0 && /\s/.test(source[j]!)) {
    j -= 1;
  }
  const start = j - "switch".length + 1;
  if (start < 0 || source.slice(start, j + 1) !== "switch") {
    return false;
  }
  return start === 0 || /[^A-Za-z0-9_$]/.test(source[start - 1]!);
}

describe("policy and the dispatcher do not hardcode command kinds", () => {
  test("a Set, array, or switch of command-kind literals is detected", () => {
    expect(commandKindContainers(`const SENSELESS = new Set<Command["kind"]>(["say", "roll"]);`)).toEqual(["array: say, roll"]);
    expect(commandKindContainers(`switch (cmd.kind) {\n  case "heal":\n    break;\n}`)).toEqual(["switch: heal"]);
    expect(commandKindContainers(`const actors = ["gm", "player"];`)).toEqual([]);
    expect(commandKindContainers(`say: { actors: ["gm"], scopes: ["ownsTarget"] }`)).toEqual([]);
  });

  test("policy.ts and execute.ts have no command-kind Set, array, or switch", () => {
    const root = join(import.meta.dir, "..", "..", "..", "..");
    const hits: string[] = [];
    for (const file of FILES) {
      const source = readFileSync(join(root, file), "utf8");
      for (const hit of commandKindContainers(source)) {
        hits.push(`${file}: ${hit}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

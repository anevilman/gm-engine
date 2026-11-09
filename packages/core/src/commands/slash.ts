import { commandKindFromSlash, getCommandRegistry } from "../registry.ts";
import type { Command, WorldState } from "../types.ts";
import type { CommandDef } from "./command-def.ts";
import { parseCommand } from "./schemas.ts";
import { defaultParse, defaultUsage } from "./slash-default.ts";

export type SlashResult = { ok: true; command: Command } | { ok: false; detail: string };

function fail(detail: string): SlashResult {
  return { ok: false, detail };
}

/** Quotes kept as one token; `{...}` / `[...]` consumed balanced so JSON can contain spaces. */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i]!)) {
      i += 1;
    }
    if (i >= text.length) {
      break;
    }
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let s = "";
      while (i < text.length && text[i] !== q) {
        if (text[i] === "\\") {
          i += 1;
          if (i < text.length) {
            s += text[i];
            i += 1;
          }
          continue;
        }
        s += text[i];
        i += 1;
      }
      if (i < text.length) {
        i += 1;
      }
      tokens.push(s);
      continue;
    }
    if (ch === "{" || ch === "[") {
      const start = i;
      let depth = 0;
      let inStr: string | null = null;
      while (i < text.length) {
        const c = text[i]!;
        if (inStr) {
          if (c === "\\") {
            i += 2;
            continue;
          }
          if (c === inStr) {
            inStr = null;
          }
          i += 1;
          continue;
        }
        if (c === '"' || c === "'") {
          inStr = c;
          i += 1;
          continue;
        }
        if (c === "{" || c === "[") {
          depth += 1;
        } else if (c === "}" || c === "]") {
          depth -= 1;
        }
        i += 1;
        if (depth === 0) {
          break;
        }
      }
      tokens.push(text.slice(start, i));
      continue;
    }
    const start = i;
    while (i < text.length && !/\s/.test(text[i]!)) {
      i += 1;
    }
    tokens.push(text.slice(start, i));
  }
  return tokens;
}

function registeredNames(): string {
  return [...getCommandRegistry().keys()].join(", ");
}

/**
 * Pure slash parser. The name is the command kind, case-insensitive.
 * `/<kind> {json}` is always accepted. Unknown names list registered commands.
 */
export function parseSlash(state: WorldState, text: string): SlashResult {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) {
    return fail("not a slash command");
  }
  const body = trimmed.slice(1).trim();
  if (body.length === 0) {
    return fail("empty slash command");
  }
  const space = body.search(/\s/);
  const verb = space === -1 ? body : body.slice(0, space);
  const rest = space === -1 ? "" : body.slice(space + 1).trim();
  const kind = commandKindFromSlash(verb);
  if (!kind) {
    return fail(`unknown command /${verb} (${registeredNames()})`);
  }
  const def = getCommandRegistry<CommandDef>().get(kind);
  if (!def) {
    return fail(`unknown command /${verb} (${registeredNames()})`);
  }
  const usage = def.slash?.usage ?? defaultUsage(kind);
  if (rest.startsWith("{")) {
    let payload: unknown;
    try {
      payload = JSON.parse(rest) as unknown;
    } catch {
      return fail(usage);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return fail(usage);
    }
    const record = payload as Record<string, unknown>;
    const parsed = parseCommand({ ...record, kind });
    if (!parsed.ok) {
      return fail(usage);
    }
    return parsed;
  }
  const tokens = tokenize(rest);
  const parse = def.slash?.parse ?? defaultParse(kind);
  const result = parse(tokens, state);
  if (!result.ok) {
    return fail(usage);
  }
  return result;
}

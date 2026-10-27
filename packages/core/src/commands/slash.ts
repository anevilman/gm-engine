import { isCreature } from "../location.ts";
import { parseFormula } from "../rules/dice.ts";
import type { Command, Entity, WorldState } from "../types.ts";

export type SlashResult = { ok: true; command: Command } | { ok: false; detail: string };

function fail(detail: string): SlashResult {
  return { ok: false, detail };
}

function tokenize(text: string): string[] {
  return text.trim().split(/\s+/).filter((part) => part.length > 0);
}

function resolveEntity(state: WorldState, token: string): { ok: true; entity: Entity } | { ok: false; detail: string } {
  const byId = state.entities[token];
  if (byId) {
    return { ok: true, entity: byId };
  }
  const lower = token.toLowerCase();
  const matches = Object.values(state.entities).filter((entity) => entity.name.toLowerCase() === lower);
  if (matches.length === 1 && matches[0]) {
    return { ok: true, entity: matches[0] };
  }
  if (matches.length > 1) {
    return { ok: false, detail: `entity name "${token}" is not unique` };
  }
  return { ok: false, detail: `unknown entity ${token}` };
}

function parseDc(tokens: string[], start: number): { dc?: number; rest: string[] } {
  const first = tokens[start];
  const second = tokens[start + 1];
  if (first && first.toLowerCase() === "dc" && second !== undefined) {
    const dc = Number(second);
    if (!Number.isFinite(dc)) {
      return { rest: tokens.slice(start) };
    }
    return { dc, rest: tokens.slice(start + 2) };
  }
  return { rest: tokens.slice(start) };
}

/**
 * Pure slash parser. Entity tokens match id or a case-insensitive unique name.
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
  const verb = (space === -1 ? body : body.slice(0, space)).toLowerCase();
  const rest = space === -1 ? "" : body.slice(space + 1).trim();
  const tokens = tokenize(rest);

  if (verb === "roll") {
    if (rest.length === 0) {
      return fail("usage: /roll <formula> [label]");
    }
    const direct = parseFormula(rest);
    if (direct.ok) {
      return { ok: true, command: { kind: "roll", formula: rest } };
    }
    const first = tokens[0];
    if (first) {
      const parsed = parseFormula(first);
      if (parsed.ok) {
        const label = tokens.slice(1).join(" ").trim();
        const command: Command = { kind: "roll", formula: first };
        if (label.length > 0) {
          command.label = label;
        }
        return { ok: true, command };
      }
    }
    return fail(direct.detail);
  }

  if (verb === "check") {
    const entityTok = tokens[0];
    const stat = tokens[1];
    if (!entityTok || !stat) {
      return fail("usage: /check <entity> <stat> [dc N]");
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    const { dc, rest: labelToks } = parseDc(tokens, 2);
    if (tokens[2]?.toLowerCase() === "dc" && dc === undefined) {
      return fail("dc must be a number");
    }
    const command: Command = { kind: "rollCheck", entity: who.entity.id, stat };
    if (dc !== undefined) {
      command.dc = dc;
    }
    const label = labelToks.join(" ").trim();
    if (label.length > 0) {
      command.label = label;
    }
    return { ok: true, command };
  }

  if (verb === "effect") {
    const entityTok = tokens[0];
    const slug = tokens[1];
    if (!entityTok || !slug) {
      return fail("usage: /effect <entity> <slug> [value]");
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    const valueTok = tokens[2];
    const effect: { slug: string; value?: number } = { slug };
    if (valueTok !== undefined) {
      const value = Number(valueTok);
      if (!Number.isFinite(value)) {
        return fail("effect value must be a number");
      }
      effect.value = value;
    }
    return { ok: true, command: { kind: "addEffect", target: who.entity.id, effect } };
  }

  if (verb === "uneffect") {
    const entityTok = tokens[0];
    const which = tokens[1];
    if (!entityTok || !which) {
      return fail("usage: /uneffect <entity> <effectId|slug>");
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    let effectId = which;
    if (isCreature(who.entity)) {
      const byId = who.entity.fields.effects.find((effect) => effect.id === which);
      const bySlug = who.entity.fields.effects.find((effect) => effect.slug === which);
      effectId = byId?.id ?? bySlug?.id ?? which;
    }
    return { ok: true, command: { kind: "removeEffect", target: who.entity.id, effectId } };
  }

  if (verb === "kill") {
    const entityTok = tokens[0];
    if (!entityTok) {
      return fail("usage: /kill <entity>");
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    return { ok: true, command: { kind: "killEntity", id: who.entity.id } };
  }

  if (verb === "pin" || verb === "unpin") {
    const entityTok = tokens[0];
    const path = tokens[1];
    if (!entityTok || !path) {
      return fail(`usage: /${verb} <entity> <path>`);
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    return { ok: true, command: { kind: verb, id: who.entity.id, path } };
  }

  return fail(`unknown slash command /${verb}`);
}

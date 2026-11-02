import { parseFormula } from "../rules/dice.ts";
import { activityOf } from "../rules/activity-def.ts";
import { normalizeSpellId } from "../rules/test-content.ts";
import { ACTIVITY_KINDS, type ActivityKind, type Command, type Entity, type WorldState } from "../types.ts";

export type SlashResult = { ok: true; command: Command } | { ok: false; detail: string };

function fail(detail: string): SlashResult {
  return { ok: false, detail };
}

function tokenize(text: string): string[] {
  return text.trim().split(/\s+/).filter((part) => part.length > 0);
}

/**
 * `/effect` and `/uneffect` only. Id wins, then a unique case-insensitive name.
 * Entities are considered before maps. A hit on both sides is ambiguous.
 */
function resolveBearer(state: WorldState, token: string): { ok: true; id: string } | { ok: false; detail: string } {
  const entity = state.entities[token];
  const map = state.maps[token];
  if (entity && map) {
    return { ok: false, detail: `name "${token}" is ambiguous` };
  }
  if (entity) {
    return { ok: true, id: entity.id };
  }
  if (map) {
    return { ok: true, id: map.id };
  }
  const lower = token.toLowerCase();
  const entities = Object.values(state.entities).filter((item) => item.name.toLowerCase() === lower);
  const maps = Object.values(state.maps).filter((item) => item.name.toLowerCase() === lower);
  if (entities.length > 0 && maps.length > 0) {
    return { ok: false, detail: `name "${token}" is ambiguous` };
  }
  if (entities.length === 1 && entities[0]) {
    return { ok: true, id: entities[0].id };
  }
  if (entities.length > 1) {
    return { ok: false, detail: `entity name "${token}" is not unique` };
  }
  if (maps.length === 1 && maps[0]) {
    return { ok: true, id: maps[0].id };
  }
  if (maps.length > 1) {
    return { ok: false, detail: `map name "${token}" is not unique` };
  }
  return { ok: false, detail: `unknown entity or map ${token}` };
}

function effectsOf(state: WorldState, id: string): { id: string; slug: string }[] {
  const entity = state.entities[id];
  if (entity) {
    if (entity.kind === "activity") {
      return [];
    }
    return entity.fields.effects ?? [];
  }
  return state.maps[id]?.effects ?? [];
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
    const who = resolveBearer(state, entityTok);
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
    return { ok: true, command: { kind: "addEffect", target: who.id, effect } };
  }

  if (verb === "uneffect") {
    const entityTok = tokens[0];
    const which = tokens[1];
    if (!entityTok || !which) {
      return fail("usage: /uneffect <entity> <effectId|slug>");
    }
    const who = resolveBearer(state, entityTok);
    if (!who.ok) {
      return who;
    }
    const effects = effectsOf(state, who.id);
    const byId = effects.find((effect) => effect.id === which);
    const bySlug = effects.find((effect) => effect.slug === which);
    const effectId = byId?.id ?? bySlug?.id ?? which;
    return { ok: true, command: { kind: "removeEffect", target: who.id, effectId } };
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

  if (verb === "activity" || verb === "cast" || verb === "raise") {
    if (verb === "raise") {
      const entityTok = tokens[0];
      if (!entityTok) {
        return fail("usage: /raise <entity>");
      }
      const who = resolveEntity(state, entityTok);
      if (!who.ok) {
        return who;
      }
      return {
        ok: true,
        command: { kind: "startActivity", activity: "raise-a-shield", actor: who.entity.id, targets: [] },
      };
    }
    if (verb === "cast") {
      const casterTok = tokens[0];
      const spell = tokens[1];
      if (!casterTok || !spell) {
        return fail("usage: /cast <caster> <spell> [target]");
      }
      const caster = resolveEntity(state, casterTok);
      if (!caster.ok) {
        return caster;
      }
      const kind = normalizeSpellId(spell);
      if (!kind) {
        return fail(`unknown test spell ${spell}`);
      }
      const targets: string[] = [];
      const targetTok = tokens[2];
      if (targetTok) {
        const target = resolveEntity(state, targetTok);
        if (!target.ok) {
          return target;
        }
        targets.push(target.entity.id);
      }
      return { ok: true, command: { kind: "startActivity", activity: kind as ActivityKind, actor: caster.entity.id, targets } };
    }
    const kindTok = tokens[0];
    const actorTok = tokens[1];
    if (!kindTok || !actorTok) {
      return fail("usage: /activity <kind> <actor> <targets...>");
    }
    if (!(ACTIVITY_KINDS as readonly string[]).includes(kindTok)) {
      return fail(`unknown activity ${kindTok}`);
    }
    const actor = resolveEntity(state, actorTok);
    if (!actor.ok) {
      return actor;
    }
    const targets: string[] = [];
    for (const tok of tokens.slice(2)) {
      const target = resolveEntity(state, tok);
      if (!target.ok) {
        return target;
      }
      targets.push(target.entity.id);
    }
    return { ok: true, command: { kind: "startActivity", activity: kindTok as ActivityKind, actor: actor.entity.id, targets } };
  }

  if (verb === "damage") {
    const targetTok = tokens[0];
    const qty = tokens[1];
    if (!targetTok || !qty) {
      return fail("usage: /damage <target> <formula|N> [type] [nonlethal]");
    }
    const who = resolveEntity(state, targetTok);
    if (!who.ok) {
      return who;
    }
    const restToks = tokens.slice(2);
    const nonlethal = restToks.some((tok) => tok.toLowerCase() === "nonlethal");
    const typeTok = restToks.find((tok) => tok.toLowerCase() !== "nonlethal");
    const type = typeTok ?? "untyped";
    const asNumber = Number(qty);
    const command: Command = { kind: "damage", target: who.entity.id, type };
    if (nonlethal) {
      command.nonlethal = true;
    }
    if (/^\d+(\.\d+)?$/.test(qty) && Number.isFinite(asNumber)) {
      command.amount = asNumber;
    } else {
      const parsed = parseFormula(qty);
      if (!parsed.ok) {
        return fail(parsed.detail);
      }
      command.formula = qty;
    }
    return { ok: true, command };
  }

  if (verb === "turnstart" || verb === "turnend") {
    const entityTok = tokens[0];
    if (!entityTok) {
      return fail(`usage: /${verb} <entity>`);
    }
    const who = resolveEntity(state, entityTok);
    if (!who.ok) {
      return who;
    }
    return { ok: true, command: { kind: verb === "turnstart" ? "startTurn" : "endTurn", actor: who.entity.id } };
  }

  if (verb === "decide" || verb === "accept" || verb === "decline" || verb === "answer" || verb === "cancel") {
    const pending = state.pending;
    const pausedId = pending?.paused?.activityId;
    const pausedActivity = pausedId ? activityOf(state, pausedId) : undefined;
    const rootSeq = pausedActivity?.fields.rootSeq ?? 0;
    const decisionId = pending?.paused?.decision.id ?? "none";
    if (verb === "cancel") {
      return { ok: true, command: { kind: "cancelAction", ...(pausedId ? { activityId: pausedId } : {}), rootSeq } };
    }
    if (verb === "accept" || verb === "decline") {
      return {
        ok: true,
        command: { kind: "resolveDecision", rootSeq, decisionId, answer: { optionId: verb === "accept" ? "use" : "decline" } },
      };
    }
    if (verb === "decide") {
      const optionId = tokens[0];
      if (!optionId) {
        return fail("usage: /decide <optionId>");
      }
      return { ok: true, command: { kind: "resolveDecision", rootSeq, decisionId, answer: { optionId } } };
    }
    const jsonText = rest;
    if (!jsonText) {
      return fail("usage: /answer <json step atoms>");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText) as unknown;
    } catch {
      return fail("answer must be JSON step atoms");
    }
    const steps = Array.isArray(parsed) ? parsed : [parsed];
    return {
      ok: true,
      command: { kind: "resolveDecision", rootSeq, decisionId, answer: { steps: steps as never } },
    };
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

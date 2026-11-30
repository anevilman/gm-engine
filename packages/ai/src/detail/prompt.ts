import { mapChildren, type WorldState } from "@gm-engine/core";
import { hostMapId } from "./order.ts";

/**
 * Ancestor prompts included in one detail call.
 * Tokens are estimated as characters / 4 (see `CHARS_PER_TOKEN`).
 * The walk goes from the parent to the world root.
 * Prompts farther from the item are dropped first until the remainder fits.
 * If the nearest ancestor alone exceeds the budget, that prompt is cut to the budget.
 */
export const ANCESTOR_TOKEN_BUDGET = 1500;

/** One token ≈ four characters. The detail pass does not call a tokenizer. */
export const CHARS_PER_TOKEN = 4;

export const DETAIL_NAME_MAX = 60;
export const DETAIL_DESCRIPTION_MAX = 600;

const DETAIL_SYSTEM = [
  "You fill narrative text for one existing place or creature.",
  "Reply with JSON only, matching the schema.",
  "Do not contradict existing text. You may add to a filled description.",
  "Do not write stat-like numbers: no HP, AC, DCs, damage, levels, or dice.",
  "Invented names must be unique in this world.",
].join(" ");

export interface AncestorContext {
  id: string;
  prompt?: string;
  name?: string;
}

export function detailSchema(opts: { name: boolean; description: boolean }): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (opts.name) {
    properties["name"] = { type: "string", minLength: 1, maxLength: DETAIL_NAME_MAX };
    required.push("name");
  }
  if (opts.description) {
    properties["description"] = { type: "string", minLength: 1, maxLength: DETAIL_DESCRIPTION_MAX };
    required.push("description");
  }
  return {
    type: "object",
    additionalProperties: false,
    required,
    properties,
  };
}

export function detailMessages(
  state: WorldState,
  id: string,
  budget = ANCESTOR_TOKEN_BUDGET,
): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: DETAIL_SYSTEM },
    { role: "user", content: userYaml(state, id, budget) },
  ];
}

/** Append names the previous try collided with. Empty fields stay omitted. */
export function withAvoid(
  messages: { role: "system" | "user"; content: string }[],
  names: readonly string[],
): { role: "system" | "user"; content: string }[] {
  const unique = [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 0))];
  if (unique.length === 0) {
    return messages;
  }
  const block = ["avoid:", ...unique.map((name) => `  - ${yamlScalar(name)}`)].join("\n");
  return messages.map((message, index) =>
    index === messages.length - 1 && message.role === "user" ? { ...message, content: `${message.content}\n${block}` } : message,
  );
}

/**
 * Nearest ancestor first. Farthest prompts that do not fit are omitted.
 * A nearest prompt longer than the budget is cut to the budget.
 */
export function trimAncestors(chain: readonly AncestorContext[], budget = ANCESTOR_TOKEN_BUDGET): AncestorContext[] {
  const maxChars = budget * CHARS_PER_TOKEN;
  const kept: AncestorContext[] = [];
  let used = 0;
  for (const ancestor of chain) {
    const prompt = ancestor.prompt?.trim() ?? "";
    if (used + prompt.length <= maxChars) {
      kept.push(ancestor);
      used += prompt.length;
      continue;
    }
    if (kept.length === 0 && prompt.length > 0) {
      kept.push({ ...ancestor, prompt: prompt.slice(0, maxChars) });
    }
    break;
  }
  return kept;
}

export function ancestorChain(state: WorldState, id: string): AncestorContext[] {
  const chain: AncestorContext[] = [];
  const seen = new Set<string>();
  let current = hostMapId(state, id);
  while (current && !seen.has(current)) {
    seen.add(current);
    const map = state.maps[current];
    if (!map) {
      break;
    }
    const prompt = map.prompt?.trim() ?? "";
    const name = map.name.trim();
    chain.push({
      id: map.id,
      ...(prompt ? { prompt } : {}),
      ...(name ? { name } : {}),
    });
    current = map.parentMapId ?? undefined;
  }
  return chain;
}

function userYaml(state: WorldState, id: string, budget: number): string {
  const lines: string[] = ["item:"];
  for (const line of itemFields(state, id)) {
    lines.push(`  ${line}`);
  }
  const ancestors = trimAncestors(ancestorChain(state, id), budget);
  if (ancestors.length > 0) {
    lines.push("ancestors:");
    for (const ancestor of ancestors) {
      const fields = ancestorFields(ancestor);
      fields.forEach((field, index) => {
        lines.push(index === 0 ? `  - ${field}` : `    ${field}`);
      });
    }
  }
  const names = relevantNames(state, id);
  if (names.length > 0) {
    lines.push("names:");
    for (const name of names) {
      lines.push(`  - ${yamlScalar(name)}`);
    }
  }
  const links = linkRows(state, id);
  if (links.length > 0) {
    lines.push("links:");
    for (const link of links) {
      const fields = linkFields(link);
      fields.forEach((field, index) => {
        lines.push(index === 0 ? `  - ${field}` : `    ${field}`);
      });
    }
  }
  return lines.join("\n");
}

function itemFields(state: WorldState, id: string): string[] {
  const map = state.maps[id];
  const entity = state.entities[id];
  const kind = map ? map.kind : entity && entity.kind !== "activity" ? entity.kind : "entity";
  const tags = map?.generationTags ?? (entity && entity.kind !== "activity" ? entity.generationTags : undefined) ?? [];
  const prompt = (map?.prompt ?? (entity && entity.kind !== "activity" ? entity.prompt : "") ?? "").trim();
  const description = (map?.description ?? (entity && entity.kind !== "activity" ? entity.description : "") ?? "").trim();
  const lines = [`id: ${yamlScalar(id)}`, `kind: ${yamlScalar(kind)}`];
  if (tags.length > 0) {
    lines.push(`tags: [${tags.join(", ")}]`);
  }
  if (prompt) {
    lines.push(`prompt: ${yamlScalar(prompt)}`);
  }
  if (description) {
    lines.push(`description: ${yamlScalar(description)}`);
  }
  return lines;
}

function ancestorFields(ancestor: AncestorContext): string[] {
  const lines = [`id: ${yamlScalar(ancestor.id)}`];
  if (ancestor.name) {
    lines.push(`name: ${yamlScalar(ancestor.name)}`);
  }
  if (ancestor.prompt) {
    lines.push(`prompt: ${yamlScalar(ancestor.prompt)}`);
  }
  return lines;
}

interface LinkRow {
  type: string;
  target: string;
  reason: string;
  tags: string[];
  name?: string;
}

function linkFields(link: LinkRow): string[] {
  const lines = [`type: ${yamlScalar(link.type)}`, `target: ${yamlScalar(link.target)}`, `reason: ${yamlScalar(link.reason)}`];
  if (link.tags.length > 0) {
    lines.push(`tags: [${link.tags.join(", ")}]`);
  }
  if (link.name) {
    lines.push(`name: ${yamlScalar(link.name)}`);
  }
  return lines;
}

function linkRows(state: WorldState, id: string): LinkRow[] {
  const rows: LinkRow[] = [];
  for (const link of state.links ?? []) {
    const other = link.sourceId === id ? link.targetId : link.targetId === id ? link.sourceId : undefined;
    if (!other) {
      continue;
    }
    const tags = tagsOf(state, other);
    const name = writtenName(state, other);
    rows.push({
      type: link.type,
      target: other,
      reason: link.reason,
      tags,
      ...(name ? { name } : {}),
    });
  }
  rows.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.target < b.target ? -1 : a.target > b.target ? 1 : 0));
  return rows;
}

function relevantNames(state: WorldState, id: string): string[] {
  const names: string[] = [];
  const add = (name: string | undefined) => {
    const trimmed = name?.trim() ?? "";
    if (trimmed.length === 0 || names.includes(trimmed)) {
      return;
    }
    names.push(trimmed);
  };
  const host = hostMapId(state, id);
  if (host) {
    add(state.maps[host]?.name);
    for (const child of mapChildren(state, host)) {
      if (child !== id) {
        add(state.maps[child]?.name);
      }
    }
    for (const entity of Object.values(state.entities)) {
      if (entity.id === id || entity.kind === "activity" || entity.unplaced === true) {
        continue;
      }
      if (entity.location.kind === "map" && entity.location.mapId === host) {
        add(entity.name);
      }
    }
  }
  for (const link of state.links ?? []) {
    if (link.sourceId === id) {
      add(writtenName(state, link.targetId));
    } else if (link.targetId === id) {
      add(writtenName(state, link.sourceId));
    }
  }
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return names;
}

function tagsOf(state: WorldState, id: string): string[] {
  return state.maps[id]?.generationTags ?? state.entities[id]?.generationTags ?? [];
}

function writtenName(state: WorldState, id: string): string | undefined {
  const name = (state.maps[id]?.name ?? state.entities[id]?.name ?? "").trim();
  return name.length > 0 ? name : undefined;
}

function yamlScalar(value: string): string {
  if (value === "" || /[:#\n[\]{}&*!|>'"%@`,]/.test(value) || value !== value.trim()) {
    return JSON.stringify(value);
  }
  return value;
}

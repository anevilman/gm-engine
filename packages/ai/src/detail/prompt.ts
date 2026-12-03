import { mapChildren, type FeatureAttribute, type WorldState } from "@gm-engine/core";
import { renderFields, yamlScalar, yamlText } from "../prompt/yaml.ts";
import { hostMapId } from "./order.ts";

/**
 * Ancestor prompts included in one detail call.
 * Tokens are estimated as characters / 4 (see `CHARS_PER_TOKEN`).
 * The walk goes from the parent to the world root.
 * Prompts farther from the item are dropped first until the remainder fits.
 * If the nearest ancestor alone exceeds the budget, that prompt is cut to the budget.
 * Names and descriptions on a kept ancestor are not cut.
 */
export const ANCESTOR_TOKEN_BUDGET = 1500;

/**
 * Detailed siblings included in one detail call.
 * Tokens are estimated as characters / 4, counted on the sibling YAML entries
 * (not the `siblings:` header). Later siblings are dropped first. If the
 * remainder still exceeds the budget, descriptions are cut from the last kept
 * sibling backward. The section is omitted when no detailed sibling remains.
 */
export const SIBLING_TOKEN_BUDGET = 800;

/**
 * Names already written on other maps and entities, sent as `taken_names`.
 * Order: sibling names (sibling order), then the nearest ancestor's relatives
 * outward (that ancestor's name, its other child maps, and entities hosted on
 * it), then every other written name by id. The item's own name is left out.
 * Capped at this many entries. The section is omitted when empty.
 * A collision retry appends the colliding names, dropping earlier tail entries
 * so the cap still holds.
 */
export const TAKEN_NAMES_LIMIT = 80;

/** One token ≈ four characters. The detail pass does not call a tokenizer. */
export const CHARS_PER_TOKEN = 4;

export const DETAIL_NAME_MAX = 60;
export const DETAIL_DESCRIPTION_MAX = 800;

/** Told to the model on the try after a blank or id-like name. */
export const DETAIL_NAME_RETRY = "The name must be a short proper noun, never an id.";

export const DETAIL_SYSTEM = [
  "You name and describe one place or creature in a fantasy world for a game master.",
  "Return JSON with exactly these fields:",
  '- "name": a proper name for the item (1 to 4 words), like "Millrace Hollow" or "Edda Vane". Never an id, never text containing "map_" or "ent_".',
  '- "description": 2 to 4 sentences, under 500 characters. If the item already has a description, keep its meaning and build on it; do not contradict it.',
  "Use the item's prompt as the core idea, and ancestors and links only as background.",
  "Do not reuse any name listed under taken_names.",
  "No game statistics: no HP, AC, DCs, damage, levels, or dice.",
].join("\n");

export interface AncestorContext {
  id: string;
  prompt?: string;
  name?: string;
  description?: string;
}

export interface DetailMessageOptions {
  siblingBudget?: number;
  /** Colliding names from the previous try. Appended under `taken_names`. */
  extraTaken?: readonly string[];
  /** Set on the try after a blank or id-like name. */
  nameNote?: boolean;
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
  opts: DetailMessageOptions = {},
): { role: "system" | "user"; content: string }[] {
  return [
    { role: "system", content: DETAIL_SYSTEM },
    { role: "user", content: userYaml(state, id, budget, opts) },
  ];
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
    const description = map.description?.trim() ?? "";
    chain.push({
      id: map.id,
      ...(prompt ? { prompt } : {}),
      ...(name ? { name } : {}),
      ...(description ? { description } : {}),
    });
    current = map.parentMapId ?? undefined;
  }
  return chain;
}

interface SiblingRow {
  id: string;
  kind: string;
  tags: string[];
  name?: string;
  description?: string;
  detailed: boolean;
}

interface NestedAncestor extends AncestorContext {
  child?: NestedAncestor;
}

function userYaml(state: WorldState, id: string, budget: number, opts: DetailMessageOptions): string {
  const lines: string[] = ["item:"];
  for (const line of itemFields(state, id)) {
    lines.push(`  ${line}`);
  }
  lines.push(...featureLines(featuresOf(state, id)));
  const nested = nestAncestors(trimAncestors(ancestorChain(state, id), budget));
  if (nested) {
    lines.push("ancestors:");
    lines.push(...renderAncestor(nested, 2));
  }
  const siblings = fitSiblings(detailedSiblings(state, id), opts.siblingBudget ?? SIBLING_TOKEN_BUDGET);
  if (siblings.length > 0) {
    lines.push("siblings:");
    for (const sibling of siblings) {
      lines.push(...renderFields(siblingFields(sibling), 2));
    }
  }
  const names = takenNames(state, id, opts.extraTaken ?? []);
  if (names.length > 0) {
    lines.push("taken_names:");
    for (const name of names) {
      lines.push(`  - ${yamlText(name)}`);
    }
  }
  if (opts.nameNote) {
    lines.push(DETAIL_NAME_RETRY);
  }
  return `${lines.join("\n")}\n`;
}

function nestAncestors(chain: readonly AncestorContext[]): NestedAncestor | undefined {
  if (chain.length === 0) {
    return undefined;
  }
  let child: NestedAncestor | undefined;
  for (let index = 0; index < chain.length; index += 1) {
    const ancestor = chain[index];
    if (!ancestor) {
      continue;
    }
    child = { ...ancestor, ...(child ? { child } : {}) };
  }
  return child;
}

function renderAncestor(node: NestedAncestor, dashIndent: number): string[] {
  const lines = renderFields(ancestorFields(node), dashIndent);
  if (node.child) {
    lines.push(`${" ".repeat(dashIndent + 2)}children:`);
    lines.push(...renderAncestor(node.child, dashIndent + 4));
  }
  return lines;
}

function featuresOf(state: WorldState, id: string): FeatureAttribute[] {
  const map = state.maps[id];
  if (map) {
    return map.features ?? [];
  }
  const entity = state.entities[id];
  if (!entity || entity.kind === "activity") {
    return [];
  }
  return entity.features ?? [];
}

/** One line per feature. Omitted when the item has none. Ancestors are not included. */
function featureLines(features: readonly FeatureAttribute[]): string[] {
  if (features.length === 0) {
    return [];
  }
  const lines = ["features:"];
  for (const feature of features) {
    const tags = feature.tags.length > 0 ? ` [${feature.tags.join(", ")}]` : "";
    lines.push(`  - ${yamlScalar(feature.name)}: ${yamlText(feature.value)}${tags}`);
  }
  return lines;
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
    lines.push(`description: ${yamlText(description)}`);
  }
  return lines;
}

function ancestorFields(ancestor: AncestorContext): string[] {
  const lines = [`id: ${yamlScalar(ancestor.id)}`];
  if (ancestor.name) {
    lines.push(`name: ${yamlText(ancestor.name)}`);
  }
  if (ancestor.description) {
    lines.push(`description: ${yamlText(ancestor.description)}`);
  }
  if (ancestor.prompt) {
    lines.push(`prompt: ${yamlScalar(ancestor.prompt)}`);
  }
  return lines;
}

function siblingFields(row: SiblingRow): string[] {
  const lines = [`id: ${yamlScalar(row.id)}`, `kind: ${yamlScalar(row.kind)}`];
  if (row.tags.length > 0) {
    lines.push(`tags: [${row.tags.join(", ")}]`);
  }
  if (row.name) {
    lines.push(`name: ${yamlText(row.name)}`);
  }
  if (row.description) {
    lines.push(`description: ${yamlText(row.description)}`);
  }
  return lines;
}

function detailedSiblings(state: WorldState, id: string): SiblingRow[] {
  return siblingRows(state, id).filter((row) => row.detailed);
}

function siblingRows(state: WorldState, id: string): SiblingRow[] {
  const map = state.maps[id];
  if (map) {
    const parent = map.parentMapId ?? null;
    return Object.values(state.maps)
      .filter((other) => other.id !== id && (other.parentMapId ?? null) === parent)
      .sort(byLinkSeq)
      .map((other) => rowFrom(other.id, other.kind, other.generationTags, other.name, other.description, other.detailReview !== undefined));
  }
  const host = hostMapId(state, id);
  if (!host) {
    return [];
  }
  return Object.values(state.entities)
    .filter((entity) => entity.kind !== "activity" && entity.id !== id && hostMapId(state, entity.id) === host)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((entity) =>
      rowFrom(entity.id, entity.kind, entity.generationTags, entity.name, entity.description, entity.detailReview !== undefined),
    );
}

function rowFrom(
  id: string,
  kind: string,
  tags: string[] | undefined,
  name: string,
  description: string | undefined,
  detailed: boolean,
): SiblingRow {
  const trimmedName = name.trim();
  const trimmedDescription = description?.trim() ?? "";
  return {
    id,
    kind,
    tags: tags ?? [],
    ...(trimmedName ? { name: trimmedName } : {}),
    ...(trimmedDescription ? { description: trimmedDescription } : {}),
    detailed,
  };
}

function byLinkSeq(a: { id: string; linkSeq?: number }, b: { id: string; linkSeq?: number }): number {
  const bySeq = (a.linkSeq ?? 0) - (b.linkSeq ?? 0);
  if (bySeq !== 0) {
    return bySeq;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function fitSiblings(rows: readonly SiblingRow[], budget: number): SiblingRow[] {
  const maxChars = budget * CHARS_PER_TOKEN;
  const kept = rows.map((row) => ({ ...row, tags: [...row.tags] }));
  while (kept.length > 1 && siblingChars(kept) > maxChars) {
    kept.pop();
  }
  let guard = kept.length * 8 + 4;
  while (siblingChars(kept) > maxChars && guard > 0) {
    guard -= 1;
    let cut = false;
    for (let index = kept.length - 1; index >= 0; index -= 1) {
      const row = kept[index];
      if (!row?.description) {
        continue;
      }
      const over = Math.max(1, siblingChars(kept) - maxChars);
      const next = row.description.slice(0, Math.max(0, row.description.length - over));
      if (next.trim().length === 0) {
        delete row.description;
      } else {
        row.description = next;
      }
      cut = true;
      break;
    }
    if (!cut) {
      break;
    }
  }
  return kept;
}

function siblingChars(rows: readonly SiblingRow[]): number {
  const lines: string[] = [];
  for (const row of rows) {
    lines.push(...renderFields(siblingFields(row), 2));
  }
  return lines.join("\n").length;
}

export function takenNames(state: WorldState, id: string, extra: readonly string[] = []): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (name: string | undefined) => {
    const trimmed = name?.trim() ?? "";
    if (trimmed.length === 0 || names.length >= TAKEN_NAMES_LIMIT) {
      return;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    names.push(trimmed);
  };
  for (const row of siblingRows(state, id)) {
    add(row.name);
  }
  const onPath = new Set<string>(ancestorChain(state, id).map((ancestor) => ancestor.id));
  if (state.maps[id]) {
    onPath.add(id);
  }
  for (const ancestor of ancestorChain(state, id)) {
    add(ancestor.name);
    for (const child of mapChildren(state, ancestor.id)) {
      if (child === id || onPath.has(child)) {
        continue;
      }
      add(state.maps[child]?.name);
    }
    for (const entity of Object.values(state.entities)) {
      if (entity.kind === "activity" || entity.id === id || hostMapId(state, entity.id) !== ancestor.id) {
        continue;
      }
      add(entity.name);
    }
  }
  const rest = [
    ...Object.values(state.maps).map((map) => ({ id: map.id, name: map.name })),
    ...Object.values(state.entities).map((entity) => ({ id: entity.id, name: entity.name })),
  ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const row of rest) {
    if (row.id === id) {
      continue;
    }
    add(row.name);
  }
  for (const name of extra) {
    const trimmed = name.trim();
    if (trimmed.length === 0 || seen.has(trimmed.toLowerCase())) {
      continue;
    }
    if (names.length >= TAKEN_NAMES_LIMIT) {
      const dropped = names.pop();
      if (dropped) {
        seen.delete(dropped.toLowerCase());
      }
    }
    seen.add(trimmed.toLowerCase());
    names.push(trimmed);
  }
  return names;
}

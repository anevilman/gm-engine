import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findHitsInText, parseAllowlist, parseTermFile } from "./denylist.ts";
import { orcImportGate } from "./orc-gate.ts";

/** CLI allowlist. The pipeline itself accepts any Foundry-shaped doc. */
export const IMPORT_TARGETS = [
  "packs/pf2e/pathfinder-monster-core/goblin-warrior.json",
  "packs/pf2e/pathfinder-monster-core/skeleton-guard.json",
  "packs/pf2e/actions/basic/step.json",
  "packs/pf2e/actions/basic/stride.json",
] as const;

const SELECTORS = new Set([
  "all-checks",
  "all-dcs",
  "ac",
  "attack-roll",
  "perception",
  "fortitude",
  "reflex",
  "will",
  "saving-throw",
  "damage",
  "speed",
]);

const MOD_TYPES = new Set(["status", "circumstance", "item", "proficiency", "untyped"]);

export interface TemplateSource {
  pack: string;
  foundryId: string;
  foundryCommit: string;
  license: "ORC";
}

export interface TemplateRecord {
  id: string;
  kind: string;
  version: number;
  source: TemplateSource;
  data: Record<string, unknown>;
}

export interface CatalogFile {
  foundryCommit: string;
  templates: TemplateRecord[];
}

export interface SkippedDoc {
  path: string;
  name?: string;
  reasons: string[];
}

export interface UnmappedRule {
  path: string;
  key: string;
  reason: string;
}

export interface IgnoredField {
  path: string;
  field: string;
  detail: string;
}

export interface ImportReport {
  foundryCommit: string;
  accepted: { path: string; name: string; note: string }[];
  skipped: SkippedDoc[];
  unmappedRuleElements: UnmappedRule[];
  ignored: IgnoredField[];
}

export interface ImportResult {
  catalog: CatalogFile;
  report: ImportReport;
  activitySource: string;
}

export class DenylistImportError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "DenylistImportError";
  }
}

interface DocInput {
  path: string;
  doc: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function htmlToText(html: string): string {
  return html
    .replace(/@UUID\[([^\]]*)\](?:\{([^}]*)\})?/g, (_full, inner: string, label?: string) => {
      if (label && label.length > 0) {
        return label;
      }
      const last = inner.split(".").pop() ?? "";
      return last.replace(/-/g, " ");
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function descriptionText(system: Record<string, unknown> | undefined): string {
  const description = system?.["description"];
  if (typeof description === "string") {
    return htmlToText(description);
  }
  if (isRecord(description) && typeof description["value"] === "string") {
    return htmlToText(description["value"]);
  }
  return "";
}

function stable(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stable).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function numericValue(value: unknown): number | "$value" | "-$value" | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  if (value === "$value" || value === "-$value") {
    return value;
  }
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  return undefined;
}

function selectorOk(selector: string): boolean {
  return SELECTORS.has(selector) || selector.startsWith("skill:");
}

/** Map one Foundry rule element. Anything we do not understand is unmapped. */
export function mapRuleElement(raw: unknown): { hook?: Record<string, unknown>; unmapped?: { key: string; reason: string } } {
  if (!isRecord(raw)) {
    return { unmapped: { key: "?", reason: "rule element is not an object" } };
  }
  const key = typeof raw["key"] === "string" ? raw["key"] : "?";
  if (raw["predicate"] !== undefined) {
    return { unmapped: { key, reason: "predicate is not mapped" } };
  }
  if (key === "FlatModifier") {
    const selector = raw["selector"];
    const type = raw["type"];
    if (typeof selector !== "string" || !selectorOk(selector)) {
      return { unmapped: { key, reason: `selector ${String(selector)} is not mapped` } };
    }
    if (typeof type !== "string" || !MOD_TYPES.has(type)) {
      return { unmapped: { key, reason: `modifier type ${String(type)} is not mapped` } };
    }
    const value = numericValue(raw["value"]);
    if (value === undefined) {
      return { unmapped: { key, reason: "modifier value is not a number or $value" } };
    }
    const slug = typeof raw["slug"] === "string" && raw["slug"].length > 0 ? raw["slug"] : `flat-${selector}`;
    return {
      hook: {
        kind: "modifier",
        reach: "self",
        mod: { slug, type, selector, value },
      },
    };
  }
  if (key === "Immunity" || key === "Weakness" || key === "Resistance") {
    const type = typeof raw["type"] === "string" ? raw["type"] : "";
    if (type.length === 0) {
      return { unmapped: { key, reason: "missing damage type" } };
    }
    const iwr = key === "Immunity" ? "immunity" : key === "Weakness" ? "weakness" : "resistance";
    const entry: IwrListEntry = { type };
    if (iwr !== "immunity") {
      const value = numericValue(raw["value"]);
      if (typeof value !== "number") {
        return { unmapped: { key, reason: "value is not a number" } };
      }
      entry.value = value;
    }
    const exceptions = exceptionsOf(raw);
    if (exceptions) {
      entry.exceptions = exceptions;
    }
    return { hook: iwrHook(iwr, entry) };
  }
  return { unmapped: { key, reason: `rule element ${key} is not mapped` } };
}

function traitValues(system: Record<string, unknown> | undefined): string[] {
  const traits = system?.["traits"];
  if (!isRecord(traits) || !Array.isArray(traits["value"])) {
    return [];
  }
  return traits["value"].filter((item): item is string => typeof item === "string");
}

function rarityOf(system: Record<string, unknown> | undefined): string | undefined {
  const traits = system?.["traits"];
  if (isRecord(traits) && typeof traits["rarity"] === "string") {
    return traits["rarity"];
  }
  return undefined;
}

export interface IwrListEntry {
  type: string;
  value?: number;
  exceptions?: string[];
}

export interface IwrLists {
  immunities: IwrListEntry[];
  weaknesses: IwrListEntry[];
  resistances: IwrListEntry[];
}

function exceptionsOf(item: Record<string, unknown>): string[] | undefined {
  const raw = item["exceptions"];
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const list = raw.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
  return list.length > 0 ? list : undefined;
}

/** One `iwr` hook. Immunities omit `value`. Empty `exceptions` are omitted. */
export function iwrHook(iwr: "immunity" | "weakness" | "resistance", entry: IwrListEntry): Record<string, unknown> {
  const hook: Record<string, unknown> = { kind: "iwr", iwr, type: entry.type, reach: "self" };
  if (iwr !== "immunity" && entry.value !== undefined) {
    hook["value"] = entry.value;
  }
  if (entry.exceptions && entry.exceptions.length > 0) {
    hook["exceptions"] = entry.exceptions;
  }
  return hook;
}

/** Immunity hooks, then weakness, then resistance. */
export function iwrHooksFromLists(lists: IwrLists): Record<string, unknown>[] {
  return [
    ...lists.immunities.map((entry) => iwrHook("immunity", entry)),
    ...lists.weaknesses.map((entry) => iwrHook("weakness", entry)),
    ...lists.resistances.map((entry) => iwrHook("resistance", entry)),
  ];
}

/** Unlimited effect that carries the creature's IWR hooks. Absent when there are none. */
export function iwrEffect(hooks: Record<string, unknown>[]): Record<string, unknown> | undefined {
  if (hooks.length === 0) {
    return undefined;
  }
  return {
    id: "eff_iwr",
    slug: "iwr",
    kind: "other",
    duration: { kind: "unlimited" },
    hooks,
  };
}

function attributeIwr(attributes: Record<string, unknown> | undefined): IwrLists {
  const immunities: IwrListEntry[] = [];
  const resistances: IwrListEntry[] = [];
  const weaknesses: IwrListEntry[] = [];
  const read = (key: "immunities" | "resistances" | "weaknesses", into: IwrListEntry[], valued: boolean): void => {
    const raw = attributes?.[key];
    if (!Array.isArray(raw)) {
      return;
    }
    for (const item of raw) {
      if (!isRecord(item) || typeof item["type"] !== "string" || item["type"].length === 0) {
        continue;
      }
      const entry: IwrListEntry = { type: item["type"] };
      if (valued) {
        const value = Number(item["value"] ?? 0);
        if (!Number.isFinite(value)) {
          continue;
        }
        entry.value = value;
      }
      const exceptions = exceptionsOf(item);
      if (exceptions) {
        entry.exceptions = exceptions;
      }
      into.push(entry);
    }
  };
  read("immunities", immunities, false);
  read("weaknesses", weaknesses, true);
  read("resistances", resistances, true);
  return { immunities, weaknesses, resistances };
}

function damageRolls(system: Record<string, unknown>): { dice: string; type: string }[] {
  const rolls = system["damageRolls"];
  if (!isRecord(rolls)) {
    return [];
  }
  const out: { dice: string; type: string }[] = [];
  for (const roll of Object.values(rolls)) {
    if (!isRecord(roll) || typeof roll["damage"] !== "string" || typeof roll["damageType"] !== "string") {
      continue;
    }
    out.push({ dice: roll["damage"], type: roll["damageType"] });
  }
  return out;
}

export function renderScuttleActivity(kind: string): string {
  return `// Generated by packages/content import. Do not edit.
import { defineActivity } from "../../rules/activity-def.ts";
import { move, reaction } from "../../rules/step-builders.ts";

export default defineActivity({
  kind: ${JSON.stringify(kind)},
  cost: { reaction: true },
  traits: ["goblin"],
  run(a, step) {
    switch (step) {
      case 0:
        return { do: [reaction({ who: a.actor })], next: 1 };
      case 1: {
        const to = typeof a.x === "number" && typeof a.y === "number" ? { x: a.x, y: a.y } : undefined;
        return {
          do: [move(a.actor, { mode: "step", traits: ["step"], ...(to ? { to } : {}) })],
          done: true,
        };
      }
      default:
        return { done: true };
    }
  },
});
`;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function emptyCatalog(foundryCommit: string): CatalogFile {
  return { foundryCommit, templates: [] };
}

export function mergeCatalog(existing: CatalogFile, incoming: TemplateRecord[], foundryCommit: string): CatalogFile {
  const templates = existing.templates.map((row) => ({ ...row, data: { ...row.data }, source: { ...row.source } }));
  for (const row of incoming) {
    const versions = templates.filter((item) => item.id === row.id);
    const latest = versions.reduce<TemplateRecord | undefined>((best, item) => (!best || item.version > best.version ? item : best), undefined);
    if (latest && stable(latest.data) === stable(row.data)) {
      continue;
    }
    templates.push({ ...row, version: latest ? latest.version + 1 : row.version });
  }
  return { foundryCommit, templates };
}

function rulesOf(system: Record<string, unknown> | undefined): unknown[] {
  const rules = system?.["rules"];
  return Array.isArray(rules) ? rules : [];
}

function buildCreature(
  path: string,
  doc: Record<string, unknown>,
  foundryCommit: string,
  report: ImportReport,
): { template: TemplateRecord; activityKind: string } | undefined {
  const system = isRecord(doc["system"]) ? doc["system"] : undefined;
  const details = system && isRecord(system["details"]) ? system["details"] : undefined;
  const attributes = system && isRecord(system["attributes"]) ? system["attributes"] : undefined;
  const name = typeof doc["name"] === "string" ? doc["name"] : "Creature";
  const foundryId = typeof doc["_id"] === "string" ? doc["_id"] : "";
  const items = Array.isArray(doc["items"]) ? doc["items"] : [];
  const keptItems: Record<string, unknown>[] = [];
  for (const item of items) {
    if (!isRecord(item)) {
      continue;
    }
    const gate = orcImportGate(item);
    const itemName = typeof item["name"] === "string" ? item["name"] : "item";
    if (!gate.accept) {
      report.skipped.push({ path: `${path}#${itemName}`, name: itemName, reasons: gate.reasons });
      continue;
    }
    keptItems.push(item);
  }

  const weapons = new Map<string, Record<string, unknown>>();
  for (const item of keptItems) {
    if (item["type"] === "weapon" && typeof item["name"] === "string" && isRecord(item["system"])) {
      weapons.set(item["name"], item["system"]);
    }
  }

  const strikes: Record<string, unknown>[] = [];
  let arrows = 0;
  const effects: Record<string, unknown>[] = [];
  let activityKind = "";

  for (const raw of rulesOf(system)) {
    const mapped = mapRuleElement(raw);
    if (mapped.unmapped) {
      report.unmappedRuleElements.push({ path, key: mapped.unmapped.key, reason: mapped.unmapped.reason });
    } else if (mapped.hook) {
      effects.push({
        id: `eff_${slugify(name)}-rule-${effects.length + 1}`,
        slug: slugify(name),
        kind: "other",
        duration: { kind: "unlimited" },
        hooks: [mapped.hook],
      });
    }
  }

  for (const item of keptItems) {
    const itemName = typeof item["name"] === "string" ? item["name"] : "";
    const itemSystem = isRecord(item["system"]) ? item["system"] : {};
    const itemType = item["type"];
    for (const raw of rulesOf(itemSystem)) {
      const mapped = mapRuleElement(raw);
      if (mapped.unmapped) {
        report.unmappedRuleElements.push({ path: `${path}#${itemName}`, key: mapped.unmapped.key, reason: mapped.unmapped.reason });
      }
    }
    if (itemType === "weapon") {
      const extra = traitValues(itemSystem).filter((trait) => {
        const melee = keptItems.find((candidate) => candidate["type"] === "melee" && candidate["name"] === itemName);
        const meleeTraits = melee && isRecord(melee["system"]) ? traitValues(melee["system"]) : [];
        return !meleeTraits.includes(trait);
      });
      if (extra.length > 0) {
        report.ignored.push({
          path,
          field: "weaponTraits",
          detail: `${itemName}: ${extra.join(", ")} (on the weapon item, not the strike)`,
        });
      }
      const rarity = rarityOf(itemSystem);
      if (rarity) {
        report.ignored.push({ path, field: "rarity", detail: `${itemName} ${rarity}` });
      }
      const text = descriptionText(itemSystem);
      if (text.length > 0) {
        report.ignored.push({ path, field: "description", detail: `${itemName} flavor stripped` });
      }
    }
    if (itemType === "armor") {
      report.ignored.push({
        path,
        field: "armor",
        detail: `${itemName} acBonus folded into the creature AC`,
      });
    }
    if (itemType === "ammo" && itemSystem["quantity"] !== undefined) {
      const qty = Number(itemSystem["quantity"]);
      if (itemName.toLowerCase() === "arrows" && Number.isFinite(qty)) {
        arrows = qty;
      }
      report.ignored.push({ path, field: "consumable", detail: `${itemName} quantity ${qty} tracked as ammo` });
    }
    if (itemType === "melee") {
      const weapon = weapons.get(itemName);
      const slug = weapon && typeof weapon["slug"] === "string" && weapon["slug"].length > 0 ? weapon["slug"] : slugify(itemName);
      const range = itemSystem["range"];
      const increment = isRecord(range) && typeof range["increment"] === "number" ? range["increment"] : undefined;
      const traits = traitValues(itemSystem);
      const strike: Record<string, unknown> = {
        id: slug,
        name: itemName,
        kind: increment !== undefined ? "ranged" : "melee",
        attackBonus: isRecord(itemSystem["bonus"]) ? Number(itemSystem["bonus"]["value"] ?? 0) : 0,
        damage: damageRolls(itemSystem),
        traits,
      };
      if (increment !== undefined) {
        strike["rangeIncrement"] = increment;
      }
      const ammo = weapon && isRecord(weapon["ammo"]) && typeof weapon["ammo"]["baseType"] === "string" ? weapon["ammo"]["baseType"] : undefined;
      if (ammo) {
        strike["ammo"] = ammo;
      }
      if (traits.includes("finesse")) {
        report.ignored.push({
          path,
          field: "finesse",
          detail: `${itemName} attack bonus already includes finesse; the trait is informational`,
        });
      }
      if (traits.includes("reload-0")) {
        report.ignored.push({
          path,
          field: "reload-0",
          detail: `${itemName} does not add a reload action`,
        });
      }
      strikes.push(strike);
    }
    if (itemType === "action") {
      const text = descriptionText(itemSystem);
      const trigger = text.toLowerCase();
      if (trigger.includes("goblin ally") && trigger.includes("step")) {
        activityKind = "goblin-scuttle";
        effects.push({
          id: "eff_goblin-scuttle",
          slug: "goblin-scuttle",
          kind: "other",
          duration: { kind: "unlimited" },
          hooks: [
            {
              kind: "reaction",
              on: "move",
              when: { trait: "move", allyTrait: "goblin", adjacent: true },
              reach: "aura",
              label: itemName,
              offer: [{ kind: "startActivity", params: { kind: activityKind, actor: "$self" } }],
            },
          ],
        });
        report.accepted.push({
          path: `${path}#${itemName}`,
          name: itemName,
          note: text.replace(/\bTrigger\b/, "Trigger:").replace(/\bEffect\b/, "Effect:"),
        });
      } else if (text.length > 0) {
        report.unmappedRuleElements.push({ path: `${path}#${itemName}`, key: "Action", reason: "action is not Goblin Scuttle" });
      }
    }
  }

  const level = details && isRecord(details["level"]) ? Number(details["level"]["value"]) : 0;
  const traitsBlock = system && isRecord(system["traits"]) ? system["traits"] : undefined;
  const size = traitsBlock && isRecord(traitsBlock["size"]) && typeof traitsBlock["size"]["value"] === "string" ? traitsBlock["size"]["value"] : "med";
  const traitList = traitValues(system);
  const hpBlock = attributes && isRecord(attributes["hp"]) ? attributes["hp"] : {};
  const hpMax = Number(hpBlock["max"] ?? hpBlock["value"] ?? 1);
  const ac = attributes && isRecord(attributes["ac"]) ? Number(attributes["ac"]["value"] ?? 10) : 10;
  const perception = system && isRecord(system["perception"]) ? Number(system["perception"]["mod"] ?? 0) : 0;
  const senses = system && isRecord(system["perception"]) && Array.isArray(system["perception"]["senses"]) ? system["perception"]["senses"] : [];
  const saves = system && isRecord(system["saves"]) ? system["saves"] : {};
  const saveValue = (key: string): number => {
    const block = saves[key];
    return isRecord(block) ? Number(block["value"] ?? 0) : 0;
  };
  const speed = attributes && isRecord(attributes["speed"]) ? Number(attributes["speed"]["value"] ?? 25) : 25;
  const skillsIn = system && isRecord(system["skills"]) ? system["skills"] : {};
  const skills: Record<string, number> = {};
  for (const [skill, block] of Object.entries(skillsIn)) {
    if (isRecord(block) && typeof block["base"] === "number") {
      skills[skill] = block["base"];
    }
  }
  const languages = details && isRecord(details["languages"]) && Array.isArray(details["languages"]["value"]) ? details["languages"]["value"].join(", ") : "";
  const abilities = system?.["abilities"];
  const rarity = rarityOf(system);
  if (languages.length > 0) {
    report.ignored.push({ path, field: "languages", detail: languages });
  }
  if (senses.length > 0) {
    report.ignored.push({ path, field: "darkvision", detail: "senses are stored by Foundry and nothing in the fight reads them" });
  }
  if (rarity) {
    report.ignored.push({ path, field: "rarity", detail: rarity });
  }
  if (abilities !== undefined) {
    report.ignored.push({ path, field: "abilities", detail: "ability modifiers are already baked into AC, saves, Perception, and strike bonuses" });
  }
  if (Object.keys(skills).length > 0) {
    report.ignored.push({ path, field: "skills", detail: "stored on the creature and not read by the goblin fight" });
  }
  report.ignored.push({ path, field: "publicNotes", detail: "flavor stripped" });
  const iwrHooks = iwrHooksFromLists(attributeIwr(attributes));
  const carried = iwrEffect(iwrHooks);
  if (carried) {
    effects.push(carried);
  }
  const publication = details && isRecord(details["publication"]) ? details["publication"] : {};
  const title = typeof publication["title"] === "string" ? publication["title"] : "";
  const pack = title.toLowerCase().includes("monster") ? "pathfinder-monster-core" : slugify(title || "orc");

  const data: Record<string, unknown> = {
    name,
    level,
    size,
    traits: traitList,
    ac,
    hp: { current: hpMax, temp: 0, max: hpMax },
    perception,
    initiative: "perception",
    saves: { fortitude: saveValue("fortitude"), reflex: saveValue("reflex"), will: saveValue("will") },
    speed,
    skills,
    strikes,
    effects,
    ammo: { arrows },
    rulesText: effects.some((effect) => effect["slug"] === "goblin-scuttle")
      ? "Trigger: A goblin ally ends a move action adjacent to the goblin. Effect: The goblin warrior Steps."
      : "",
  };

  return {
    activityKind,
    template: {
      id: slugify(name),
      kind: "creature",
      version: 1,
      source: { pack, foundryId, foundryCommit, license: "ORC" },
      data,
    },
  };
}

function noteBasic(path: string, doc: Record<string, unknown>, report: ImportReport): void {
  const name = typeof doc["name"] === "string" ? doc["name"] : "Action";
  const system = isRecord(doc["system"]) ? doc["system"] : undefined;
  const text = descriptionText(system);
  const hand = name === "Step" || name === "Stride" ? `hand-written activity ${name.toLowerCase()}; mechanical text kept` : "linked action";
  report.accepted.push({ path, name, note: `${hand}. ${text}` });
  report.ignored.push({
    path,
    field: "generatedActivity",
    detail: `${name} is hand-written in rules/activities so it does not duplicate a generated kind`,
  });
}

export function importDocuments(
  docs: readonly DocInput[],
  opts: { foundryCommit: string; denylistText: string; allowlistText: string; existing?: CatalogFile },
): ImportResult {
  const report: ImportReport = {
    foundryCommit: opts.foundryCommit,
    accepted: [],
    skipped: [],
    unmappedRuleElements: [],
    ignored: [],
  };
  const incoming: TemplateRecord[] = [];
  let activityKind = "goblin-scuttle";
  for (const entry of docs) {
    const gate = orcImportGate(entry.doc);
    const name = isRecord(entry.doc) && typeof entry.doc["name"] === "string" ? entry.doc["name"] : undefined;
    if (!gate.accept) {
      report.skipped.push({ path: entry.path, ...(name ? { name } : {}), reasons: gate.reasons });
      continue;
    }
    if (!isRecord(entry.doc)) {
      report.skipped.push({ path: entry.path, reasons: ["document is not an object"] });
      continue;
    }
    const type = entry.doc["type"];
    if (type === "npc" || type === "character") {
      const built = buildCreature(entry.path, entry.doc, opts.foundryCommit, report);
      if (built) {
        incoming.push(built.template);
        if (built.activityKind) {
          activityKind = built.activityKind;
        }
        report.accepted.push({ path: entry.path, name: built.template.id, note: "creature template" });
      }
      continue;
    }
    noteBasic(entry.path, entry.doc, report);
  }
  const existing = opts.existing ?? emptyCatalog(opts.foundryCommit);
  const catalog = mergeCatalog(existing, incoming, opts.foundryCommit);
  const activitySource = renderScuttleActivity(activityKind);
  const payload = `${JSON.stringify(catalog, null, 2)}\n${JSON.stringify(report, null, 2)}\n${activitySource}`;
  const terms = parseTermFile(opts.denylistText);
  const allow = parseAllowlist(opts.allowlistText);
  const hits = findHitsInText(payload, terms, allow);
  if (hits.length > 0) {
    const first = hits[0];
    throw new DenylistImportError(`denylist hit: ${first?.term ?? "term"} line ${first?.line ?? 0}`);
  }
  return { catalog, report, activitySource };
}

export function readCatalog(path: string): CatalogFile | undefined {
  if (!existsSync(path)) {
    return undefined;
  }
  return JSON.parse(readFileSync(path, "utf8")) as CatalogFile;
}

export interface WritePaths {
  catalogPath: string;
  reportPath: string;
  activityPath: string;
}

export function writeImport(result: ImportResult, paths: WritePaths): void {
  mkdirSync(dirname(paths.catalogPath), { recursive: true });
  mkdirSync(dirname(paths.activityPath), { recursive: true });
  writeFileSync(paths.catalogPath, `${JSON.stringify(result.catalog, null, 2)}\n`);
  writeFileSync(paths.reportPath, `${JSON.stringify(result.report, null, 2)}\n`);
  writeFileSync(paths.activityPath, result.activitySource);
}

export function importFoundryTree(foundryRoot: string, opts: { foundryCommit: string; denylistText: string; allowlistText: string; existing?: CatalogFile }): ImportResult {
  const docs: DocInput[] = IMPORT_TARGETS.map((rel) => {
    const full = join(foundryRoot, rel);
    if (!existsSync(full)) {
      throw new Error(`missing Foundry doc ${rel}`);
    }
    return { path: rel, doc: JSON.parse(readFileSync(full, "utf8")) as unknown };
  });
  return importDocuments(docs, opts);
}

export function repoPaths(root: string): WritePaths {
  return {
    catalogPath: join(root, "packages/content/data/templates.json"),
    reportPath: join(root, "packages/content/data/import-report.json"),
    activityPath: join(root, "packages/core/src/content/generated/goblin-scuttle.activity.ts"),
  };
}

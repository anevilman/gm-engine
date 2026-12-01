function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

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

export function attributeIwr(attributes: Record<string, unknown> | undefined): IwrLists {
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

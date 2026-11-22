import catalog from "../../content/data/templates.json" with { type: "json" };
import handAuthored from "../../content/data/hand-authored.json" with { type: "json" };
import type { CreatureFields, FreeformEntity } from "./types.ts";
import { materializeFreeform } from "./state.ts";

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

interface CatalogFile {
  foundryCommit: string;
  templates: TemplateRecord[];
}

const FIELD_KEYS = [
  "level",
  "size",
  "traits",
  "ac",
  "hp",
  "perception",
  "saves",
  "speed",
  "skills",
  "immunities",
  "resistances",
  "weaknesses",
  "strikes",
  "shield",
  "effects",
  "initiative",
  "ammo",
  "attributes",
] as const;

export function shippedTemplates(): TemplateRecord[] {
  return [...(catalog as CatalogFile).templates, ...(handAuthored as CatalogFile).templates];
}

export function latestTemplate(id: string, rows: readonly TemplateRecord[]): TemplateRecord | undefined {
  let best: TemplateRecord | undefined;
  for (const row of rows) {
    if (row.id !== id) {
      continue;
    }
    if (!best || row.version > best.version) {
      best = row;
    }
  }
  return best;
}

/** Copy mechanical creature fields. Template-only text such as `rulesText` stays off the entity. */
export function creatureFromTemplate(
  row: TemplateRecord,
  args: {
    id: string;
    at: FreeformEntity["location"];
    controller: FreeformEntity["controller"];
    name?: string;
    side?: string;
  },
): { ok: true; entity: import("./types.ts").Entity } | { ok: false; detail: string } {
  const data = row.data;
  const fields: Record<string, unknown> = {};
  for (const key of FIELD_KEYS) {
    if (data[key] !== undefined) {
      fields[key] = data[key];
    }
  }
  if (args.side) {
    fields["side"] = args.side;
  }
  const name = args.name ?? (typeof data["name"] === "string" ? data["name"] : row.id);
  const kind = data["entityKind"] === "pc" ? "pc" : "creature";
  const freeform: FreeformEntity = {
    name,
    kind,
    fields: fields as unknown as CreatureFields,
    templateId: row.id,
    templateVersion: row.version,
    location: args.at,
    notes: { public: "", gm: "" },
    controller: args.controller ?? { kind: "gm" },
  };
  return materializeFreeform(freeform, args.id, args.at, args.controller ?? { kind: "gm" }, args.name);
}

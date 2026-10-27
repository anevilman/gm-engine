import { z } from "zod";
import { normalizeState } from "./canonical.ts";
import {
  CONDITION_SLUGS,
  EFFECT_KINDS,
  INITIAL_RNG,
  MAP_KINDS,
  MODIFIER_TYPES,
  SCHEMA_VERSION,
  SIZES,
  WORLD_MAP_ID,
  type CreatureFields,
  type Entity,
  type EntityKind,
  type FreeformEntity,
  type MapNode,
  type WorldState,
  mapId,
} from "./types.ts";

export const SquareSchema = z
  .object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
  })
  .strict();

export const GridSchema = z
  .object({
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
    squareFt: z.literal(5),
    blocked: z.array(SquareSchema).default([]),
  })
  .strict()
  .superRefine((grid, ctx) => {
    for (const square of grid.blocked) {
      if (square.x >= grid.cols || square.y >= grid.rows) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `blocked square ${square.x},${square.y} is outside the grid`,
        });
      }
    }
  });

export const NotesSchema = z
  .object({
    public: z.string(),
    gm: z.string(),
  })
  .strict();

export const LocationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("map"),
      mapId: z.string().min(1),
      at: SquareSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("carried"),
      by: z.string().min(1),
    })
    .strict(),
]);

export const ConditionSchema = z
  .object({
    slug: z.enum(CONDITION_SLUGS),
    value: z.number().finite().optional(),
    source: z.string().optional(),
  })
  .strict();

const SELECTOR_FIXED = [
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
] as const;

export const SelectorSchema = z
  .string()
  .min(1)
  .refine((value) => (SELECTOR_FIXED as readonly string[]).includes(value) || value.startsWith("skill:"), {
    message: "unknown modifier selector",
  });

export const ModifierDefSchema = z
  .object({
    slug: z.string().min(1),
    type: z.enum(MODIFIER_TYPES),
    selector: SelectorSchema,
    value: z.union([z.number().finite(), z.literal("$value"), z.literal("-$value")]),
  })
  .strict();

/** M2: only the modifier hook kind. before/after/timing/reaction arrive in M3. */
export const HookSchema = z
  .object({
    kind: z.literal("modifier"),
    mod: ModifierDefSchema,
  })
  .strict();

export const DurationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unlimited") }).strict(),
  z
    .object({
      kind: z.literal("rounds"),
      n: z.number().int().positive(),
      endsAt: z.enum(["turnStart", "turnEnd"]),
      of: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.enum(["untilTurnStart", "untilTurnEnd"]),
      of: z.string().min(1),
    })
    .strict(),
]);

export const EffectInstanceSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().min(1),
    kind: z.enum(EFFECT_KINDS),
    value: z.number().finite().optional(),
    source: z
      .object({
        entity: z.string().min(1).optional(),
        rootSeq: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    duration: DurationSchema,
    hooks: z.array(HookSchema),
    templateRef: z
      .object({
        templateId: z.string().min(1),
        templateVersion: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const EffectBodySchema = EffectInstanceSchema.omit({ id: true });

const StrikeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.enum(["melee", "ranged"]),
    attackBonus: z.number().finite(),
    damage: z.array(
      z
        .object({
          dice: z.string().min(1),
          type: z.string().min(1),
        })
        .strict(),
    ),
    traits: z.array(z.string()),
    rangeIncrement: z.number().finite().optional(),
  })
  .strict();

export const CreatureFieldsSchema = z
  .object({
    level: z.number().int(),
    size: z.enum(SIZES),
    traits: z.array(z.string()),
    ac: z.number().finite(),
    hp: z
      .object({
        current: z.number().finite(),
        temp: z.number().finite(),
        max: z.number().finite(),
      })
      .strict(),
    perception: z.number().finite(),
    saves: z
      .object({
        fortitude: z.number().finite(),
        reflex: z.number().finite(),
        will: z.number().finite(),
      })
      .strict(),
    speed: z.number().finite(),
    skills: z.record(z.string(), z.number().finite()),
    immunities: z.array(z.string()),
    resistances: z.array(z.object({ type: z.string(), value: z.number().finite() }).strict()),
    weaknesses: z.array(z.object({ type: z.string(), value: z.number().finite() }).strict()),
    strikes: z.array(StrikeSchema),
    effects: z.array(EffectInstanceSchema).default([]),
    conditions: z.array(ConditionSchema).optional(),
    gold: z.number().finite().optional(),
    inventory: z.unknown().optional(),
    rest: z.unknown().optional(),
  })
  .passthrough();

export const ItemFieldsSchema = z
  .object({
    bulk: z.number().finite().optional(),
    quantity: z.number().finite(),
    value: z.object({ gp: z.number().finite() }).strict().optional(),
    strikeId: z.string().optional(),
  })
  .passthrough();

export const FeatureFieldsSchema = z
  .object({
    blocksMovement: z.boolean(),
  })
  .passthrough();

const ControllerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("player"), playerId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("gm") }).strict(),
]);

const EntityCommon = {
  id: z.string().min(1),
  name: z.string().min(1),
  location: LocationSchema,
  notes: NotesSchema,
  controller: ControllerSchema,
  pins: z.array(z.string()),
  templateId: z.string().min(1).optional(),
  templateVersion: z.number().int().positive().optional(),
};

export const EntitySchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...EntityCommon,
      kind: z.enum(["pc", "npc", "creature"]),
      fields: CreatureFieldsSchema,
      persona: z.string().optional(),
    })
    .strict(),
  z
    .object({
      ...EntityCommon,
      kind: z.literal("item"),
      fields: ItemFieldsSchema,
    })
    .strict(),
  z
    .object({
      ...EntityCommon,
      kind: z.literal("feature"),
      fields: FeatureFieldsSchema,
    })
    .strict(),
]);

export const MapNodeSchema = z
  .object({
    id: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    name: z.string().min(1),
    kind: z.enum(MAP_KINDS),
    grid: GridSchema.optional(),
    notes: NotesSchema,
  })
  .strict();

export function defaultCreatureFields(partial?: Partial<CreatureFields>): CreatureFields {
  const hp = partial?.hp;
  return {
    level: partial?.level ?? 0,
    size: partial?.size ?? "med",
    traits: partial?.traits ?? [],
    ac: partial?.ac ?? 10,
    hp: {
      current: hp?.current ?? hp?.max ?? 1,
      temp: hp?.temp ?? 0,
      max: hp?.max ?? hp?.current ?? 1,
    },
    perception: partial?.perception ?? 0,
    saves: partial?.saves ?? { fortitude: 0, reflex: 0, will: 0 },
    speed: partial?.speed ?? 25,
    skills: partial?.skills ?? {},
    immunities: partial?.immunities ?? [],
    resistances: partial?.resistances ?? [],
    weaknesses: partial?.weaknesses ?? [],
    strikes: partial?.strikes ?? [],
    effects: partial?.effects ?? [],
    ...(partial?.gold !== undefined ? { gold: partial.gold } : {}),
    ...(partial?.inventory !== undefined ? { inventory: partial.inventory } : {}),
    ...(partial?.rest !== undefined ? { rest: partial.rest } : {}),
  };
}

export function emptyNotes(): { public: string; gm: string } {
  return { public: "", gm: "" };
}

export function initialWorldState(campaignId: string, name: string): WorldState {
  const world: MapNode = {
    id: mapId(WORLD_MAP_ID),
    parentId: null,
    name: "World",
    kind: "region",
    notes: emptyNotes(),
  };
  return normalizeState({
    version: 0,
    campaignId,
    name,
    schemaVersion: SCHEMA_VERSION,
    rng: { ...INITIAL_RNG },
    maps: { [WORLD_MAP_ID]: world },
    entities: {},
    encounter: null,
  });
}

const CREATURE_KINDS = new Set<EntityKind>(["pc", "npc", "creature"]);

export function isCreatureKind(kind: EntityKind): kind is "pc" | "npc" | "creature" {
  return CREATURE_KINDS.has(kind);
}

export function validateEntity(entity: unknown): { ok: true; entity: Entity } | { ok: false; detail: string } {
  const parsed = EntitySchema.safeParse(entity);
  if (!parsed.success) {
    return { ok: false, detail: zodDetail(parsed.error) };
  }
  return { ok: true, entity: parsed.data as Entity };
}

export function validateMapNode(node: unknown): { ok: true; map: MapNode } | { ok: false; detail: string } {
  const parsed = MapNodeSchema.safeParse(node);
  if (!parsed.success) {
    return { ok: false, detail: zodDetail(parsed.error) };
  }
  return { ok: true, map: parsed.data as MapNode };
}

export function zodDetail(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}

/** Fill defaults and drop undefined so the stored entity matches its schema. */
export function materializeFreeform(
  freeform: FreeformEntity,
  id: string,
  at: FreeformEntity["location"],
  fallbackController: Entity["controller"],
  nameOverride?: string,
): { ok: true; entity: Entity } | { ok: false; detail: string } {
  const name = nameOverride ?? freeform.name;
  const notes = freeform.notes ?? emptyNotes();
  const controller = freeform.controller ?? fallbackController;
  const template =
    freeform.templateId !== undefined
      ? {
          templateId: freeform.templateId,
          ...(freeform.templateVersion !== undefined ? { templateVersion: freeform.templateVersion } : {}),
        }
      : {};

  const rawFields: Record<string, unknown> = {
    ...(freeform.fields === undefined ? {} : { ...(freeform.fields as unknown as Record<string, unknown>) }),
  };
  let fields: unknown;
  if (freeform.kind === "item") {
    if (rawFields["quantity"] === undefined) {
      rawFields["quantity"] = 1;
    }
    const parsed = ItemFieldsSchema.safeParse(rawFields);
    if (!parsed.success) {
      return { ok: false, detail: zodDetail(parsed.error) };
    }
    fields = parsed.data;
  } else if (freeform.kind === "feature") {
    if (rawFields["blocksMovement"] === undefined) {
      rawFields["blocksMovement"] = false;
    }
    const parsed = FeatureFieldsSchema.safeParse(rawFields);
    if (!parsed.success) {
      return { ok: false, detail: zodDetail(parsed.error) };
    }
    fields = parsed.data;
  } else {
    const parsed = CreatureFieldsSchema.safeParse(
      defaultCreatureFields((freeform.fields ?? {}) as Partial<CreatureFields>),
    );
    if (!parsed.success) {
      return { ok: false, detail: zodDetail(parsed.error) };
    }
    fields = parsed.data;
  }

  const draft: Record<string, unknown> = {
    id,
    name,
    kind: freeform.kind,
    location: at,
    notes,
    controller,
    pins: [],
    fields,
    ...template,
  };
  if ((freeform.kind === "pc" || freeform.kind === "npc" || freeform.kind === "creature") && freeform.persona !== undefined) {
    draft["persona"] = freeform.persona;
  }
  return validateEntity(JSON.parse(JSON.stringify(draft)) as unknown);
}


import { z } from "zod";
import { normalizeState } from "./canonical.ts";
import { coreWorldEffects } from "./rules/core/index.ts";
import {
  EFFECT_KINDS,
  INITIAL_RNG,
  MAP_KINDS,
  MODIFIER_TYPES,
  SCHEMA_VERSION,
  SIZES,
  STEP_KINDS,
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

export const MapBackgroundSchema = z
  .object({
    asset: z
      .string()
      .min(1)
      .max(200)
      .regex(/^\/assets\/[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp)$/, "asset must be an /assets/ image path"),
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
    value: z.union([
      z.number().finite(),
      z.literal("$value"),
      z.literal("-$value"),
      z.object({ attr: z.string().min(1), neg: z.boolean().optional() }).strict(),
      z.object({ field: z.string().min(1), mul: z.number().finite().optional() }).strict(),
      z.object({ derived: z.string().min(1), mul: z.number().finite().optional() }).strict(),
    ]),
  })
  .strict();

export const StepKindSchema = z.enum(STEP_KINDS);

export const HookWhenSchema = z
  .object({
    self: z.enum(["actor", "target"]).optional(),
    damageType: z.string().min(1).optional(),
    trait: z.string().min(1).optional(),
    withoutTrait: z.string().min(1).optional(),
    degree: z.array(z.enum(["critFailure", "failure", "success", "critSuccess"])).optional(),
    attr: z
      .object({
        slug: z.string().min(1),
        gt: z.number().finite().optional(),
        eq: z.union([z.number().finite(), z.boolean()]).optional(),
        present: z.boolean().optional(),
      })
      .strict()
      .optional(),
    field: z
      .object({
        path: z.string().min(1),
        gt: z.number().finite().optional(),
        eq: z.union([z.number().finite(), z.boolean()]).optional(),
        present: z.boolean().optional(),
        gtPath: z.string().min(1).optional(),
        ltePath: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    fields: z
      .array(
        z
          .object({
            path: z.string().min(1),
            gt: z.number().finite().optional(),
            eq: z.union([z.number().finite(), z.boolean()]).optional(),
            present: z.boolean().optional(),
            gtPath: z.string().min(1).optional(),
            ltePath: z.string().min(1).optional(),
          })
          .strict(),
      )
      .optional(),
    effect: z
      .object({
        slug: z.string().min(1),
        present: z.boolean().optional(),
      })
      .strict()
      .optional(),
    param: z
      .object({
        name: z.string().min(1),
        gt: z.number().finite().optional(),
        eq: z.union([z.number().finite(), z.boolean()]).optional(),
        ne: z.union([z.number().finite(), z.boolean(), z.string().min(1)]).optional(),
        present: z.boolean().optional(),
      })
      .strict()
      .optional(),
    params: z
      .array(
        z
          .object({
            name: z.string().min(1),
            gt: z.number().finite().optional(),
            eq: z.union([z.number().finite(), z.boolean()]).optional(),
            ne: z.union([z.number().finite(), z.boolean(), z.string().min(1)]).optional(),
            present: z.boolean().optional(),
          })
          .strict(),
      )
      .optional(),
    encounterSides: z
      .object({
        lte: z.number().int().nonnegative().optional(),
        eq: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    allyTrait: z.string().min(1).optional(),
    adjacent: z.boolean().optional(),
    activityTraits: z.array(z.string().min(1)).optional(),
    notActivityKinds: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const StepAtomSchema: z.ZodType<{
  kind: z.infer<typeof StepKindSchema>;
  params: Record<string, unknown>;
  as?: string;
}> = z
  .object({
    kind: StepKindSchema,
    params: z.record(z.string(), z.unknown()),
    as: z.string().min(1).optional(),
  })
  .strict();

export const BeforeOpSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("rollTwice"),
      keep: z.enum(["higher", "lower"]),
      tag: z.enum(["fortune", "misfortune"]),
    })
    .strict(),
  z
    .object({
      op: z.literal("reduceDamage"),
      by: z.union([z.number().finite(), z.literal("$value")]),
      type: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("forbid"),
      reason: z.string().min(1),
    })
    .strict(),
  z
    .object({
      op: z.literal("replaceStep"),
      step: StepAtomSchema,
    })
    .strict(),
]);

const HookReachSchema = z.enum(["self", "carrier", "map", "aura"]).optional();

export const HookSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("modifier"),
      on: StepKindSchema.optional(),
      mod: ModifierDefSchema,
      when: HookWhenSchema.optional(),
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("before"),
      on: StepKindSchema,
      when: HookWhenSchema.optional(),
      op: BeforeOpSchema,
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("after"),
      on: StepKindSchema,
      when: HookWhenSchema.optional(),
      push: z.array(StepAtomSchema),
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("timing"),
      at: z.enum(["turnStart", "turnEnd", "expire"]),
      when: HookWhenSchema.optional(),
      push: z.array(StepAtomSchema),
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("reaction"),
      on: StepKindSchema,
      when: HookWhenSchema.optional(),
      offer: z.array(StepAtomSchema),
      label: z.string().min(1),
      rulesText: z.string().min(1).optional(),
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("iwr"),
      iwr: z.enum(["immunity", "weakness", "resistance"]),
      type: z.string().min(1),
      value: z.number().finite().optional(),
      exceptions: z.array(z.string().min(1)).optional(),
      when: HookWhenSchema.optional(),
      reach: HookReachSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("tag"),
      tag: z.string().min(1),
      when: HookWhenSchema.optional(),
      reach: HookReachSchema,
    })
    .strict(),
]);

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

export const StepSchema = StepAtomSchema;

export const DecisionOptionSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    steps: z.array(StepSchema),
  })
  .strict();

export const DecisionRequestSchema = z
  .object({
    id: z.string().min(1),
    prompt: z.string().min(1),
    rulesText: z.string().optional(),
    context: z.unknown(),
    allowed: z.array(StepKindSchema),
    options: z.array(DecisionOptionSchema).optional(),
    bounds: z.record(z.string(), z.unknown()).optional(),
    decider: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("controller"), entity: z.string().min(1) }).strict(),
      z.object({ kind: z.literal("gm") }).strict(),
    ]),
  })
  .strict();

export const QueueEntrySchema = z
  .object({
    activityId: z.string().min(1),
    step: StepAtomSchema,
    depth: z.number().int().nonnegative(),
    id: z.string().min(1),
  })
  .strict();

export const CampaignPendingSchema = z
  .object({
    queue: z.array(QueueEntrySchema),
    paused: z
      .object({
        activityId: z.string().min(1),
        stepId: z.string().min(1),
        decision: DecisionRequestSchema,
      })
      .strict()
      .optional(),
    resolvedStepIds: z.array(z.string().min(1)).optional(),
    answeredStepIds: z.array(z.string().min(1)).optional(),
    consumedReactionEffects: z.array(z.string().min(1)).optional(),
    reactionOrder: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const PendingActionSchema = CampaignPendingSchema;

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
    ammo: z.string().min(1).optional(),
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
    strikes: z.array(StrikeSchema),
    effects: z.array(EffectInstanceSchema).default([]),
    attributes: z.record(z.string(), z.union([z.number().finite(), z.boolean()])).default({}),
    gold: z.number().finite().optional(),
    inventory: z.unknown().optional(),
    rest: z.unknown().optional(),
    actions: z
      .object({
        left: z.number().int(),
        reaction: z.boolean(),
      })
      .strict()
      .optional(),
    spellcasting: z
      .object({
        attack: z.number().finite(),
        dc: z.number().finite(),
      })
      .strict()
      .optional(),
    shield: z
      .object({
        hardness: z.number().finite(),
        hp: z.object({ current: z.number().finite(), max: z.number().finite() }).strict(),
        bt: z.number().finite().optional(),
        name: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    side: z.string().min(1).optional(),
    ammo: z.record(z.string(), z.number().int().nonnegative()).optional(),
    initiative: z.string().min(1).optional(),
    attacksThisTurn: z.number().int().nonnegative().optional(),
  })
  .passthrough();

export const ItemFieldsSchema = z
  .object({
    bulk: z.number().finite().optional(),
    quantity: z.number().finite(),
    value: z.object({ gp: z.number().finite() }).strict().optional(),
    strikeId: z.string().optional(),
    effects: z.array(EffectInstanceSchema).default([]),
  })
  .passthrough();

export const FeatureFieldsSchema = z
  .object({
    blocksMovement: z.boolean(),
    effects: z.array(EffectInstanceSchema).default([]),
  })
  .passthrough();

export const ActivityFieldsSchema = z
  .object({
    kind: z.string().min(1),
    command: z.string().min(1).optional(),
    actor: z.string().min(1),
    targets: z.array(z.string()),
    parent: z.string().min(1).optional(),
    step: z.number().int().nonnegative(),
    done: z.boolean(),
    cancelled: z.boolean(),
    status: z.enum(["running", "waiting", "paused"]),
    rootSeq: z.number().int().nonnegative(),
    stepsRun: z.number().int().nonnegative().optional(),
  })
  .passthrough();

const LinkFailureSchema = z
  .object({
    attempt: z.number().int().positive().max(20),
    kind: z.string().min(1).max(40),
  })
  .strict();

const LinkReviewSchema = z
  .object({
    reason: z.string().min(1).max(500),
    model: z.string().min(1).max(200).optional(),
    attempt: z.number().int().positive().optional(),
    fallback: z.literal(true).optional(),
    flag: z.literal("noCandidate").optional(),
    failures: z.array(LinkFailureSchema).max(8).optional(),
  })
  .strict();

const DetailReviewSchema = z
  .object({
    reason: z.string().min(1).max(500),
    model: z.string().min(1).max(200).optional(),
    attempt: z.number().int().positive().optional(),
    flag: z.literal("nameCollision").optional(),
    skipped: z.array(z.enum(["name", "description"])).min(1).max(2).optional(),
    failures: z.array(LinkFailureSchema).max(8).optional(),
  })
  .strict();

const FeatureAttributeSchema = z
  .object({
    id: z.string().regex(/^fea_[1-9]\d*$/),
    name: z.string().min(1),
    value: z.string(),
    tags: z.array(z.string().min(1)).default([]),
    sourceGeneratorId: z.string().min(1).optional(),
    sourceEntryIndex: z.number().int().nonnegative().optional(),
    pinned: z.literal(true).optional(),
  })
  .strict();

const ControllerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("player"), playerId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("gm") }).strict(),
]);

const EntityCommon = {
  id: z.string().min(1),
  name: z.string(),
  prompt: z.string().default(""),
  description: z.string().default(""),
  generationTags: z.array(z.string().min(1)).default([]),
  visibility: z.enum(["all", "gm"]).default("all"),
  sourceGeneratorId: z.string().min(1).optional(),
  sourceEntryIndex: z.number().int().nonnegative().optional(),
  pendingGenerators: z.array(z.record(z.string(), z.unknown())).optional(),
  generationRefs: z
    .array(
      z
        .object({
          kind: z.enum(["map", "entity"]),
          tags: z.array(z.string().min(1)),
          id: z.string().min(1).nullable(),
        })
        .strict(),
    )
    .optional(),
  unplaced: z.boolean().optional(),
  looseTags: z.array(z.string().min(1)).min(1).optional(),
  nameFromGm: z.literal(true).optional(),
  descriptionFromGm: z.literal(true).optional(),
  linkReview: LinkReviewSchema.optional(),
  detailReview: DetailReviewSchema.optional(),
  features: z.array(FeatureAttributeSchema).optional(),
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
  z
    .object({
      ...EntityCommon,
      kind: z.literal("activity"),
      fields: ActivityFieldsSchema,
    })
    .strict(),
]);

export const MapNodeSchema = z
  .object({
    id: z.string().min(1),
    parentMapId: z.string().min(1).nullable(),
    linkSeq: z.number().int().nonnegative().default(0),
    name: z.string(),
    prompt: z.string().default(""),
    description: z.string().default(""),
    generationTags: z.array(z.string().min(1)).default([]),
    visibility: z.enum(["all", "gm"]).default("all"),
    sourceGeneratorId: z.string().min(1).optional(),
    sourceEntryIndex: z.number().int().nonnegative().optional(),
    pendingGenerators: z.array(z.record(z.string(), z.unknown())).optional(),
    generationRefs: z
      .array(
        z
          .object({
            kind: z.enum(["map", "entity"]),
            tags: z.array(z.string().min(1)),
            id: z.string().min(1).nullable(),
          })
          .strict(),
      )
      .optional(),
    unplaced: z.boolean().optional(),
    looseTags: z.array(z.string().min(1)).min(1).optional(),
    nameFromGm: z.literal(true).optional(),
    descriptionFromGm: z.literal(true).optional(),
    linkReview: LinkReviewSchema.optional(),
    detailReview: DetailReviewSchema.optional(),
    features: z.array(FeatureAttributeSchema).optional(),
    kind: z.enum(MAP_KINDS),
    grid: GridSchema.optional(),
    background: MapBackgroundSchema.optional(),
    notes: NotesSchema,
    effects: z.array(EffectInstanceSchema).default([]),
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
    strikes: partial?.strikes ?? [],
    effects: partial?.effects ?? [],
    attributes: partial?.attributes ?? {},
    ...(partial?.gold !== undefined ? { gold: partial.gold } : {}),
    ...(partial?.inventory !== undefined ? { inventory: partial.inventory } : {}),
    ...(partial?.rest !== undefined ? { rest: partial.rest } : {}),
    ...(partial?.actions !== undefined ? { actions: partial.actions } : {}),
    ...(partial?.spellcasting !== undefined ? { spellcasting: partial.spellcasting } : {}),
    ...(partial?.shield !== undefined ? { shield: partial.shield } : {}),
    ...(partial?.side !== undefined ? { side: partial.side } : {}),
    ...(partial?.ammo !== undefined ? { ammo: partial.ammo } : {}),
    ...(partial?.initiative !== undefined ? { initiative: partial.initiative } : {}),
    ...(partial?.attacksThisTurn !== undefined ? { attacksThisTurn: partial.attacksThisTurn } : {}),
  };
}

export function emptyNotes(): { public: string; gm: string } {
  return { public: "", gm: "" };
}

export function initialWorldState(campaignId: string, name: string): WorldState {
  const world: MapNode = {
    id: mapId(WORLD_MAP_ID),
    parentMapId: null,
    linkSeq: 0,
    name: "World",
    prompt: "",
    description: "",
    generationTags: [],
    visibility: "all",
    kind: "region",
    notes: emptyNotes(),
    effects: coreWorldEffects(),
  };
  return normalizeState({
    version: 0,
    campaignId,
    name,
    schemaVersion: SCHEMA_VERSION,
    worldMapId: WORLD_MAP_ID,
    rng: { ...INITIAL_RNG },
    maps: { [WORLD_MAP_ID]: world },
    entities: {},
    encounter: null,
    pending: null,
    generationFlags: [],
    links: [],
  });
}

const CREATURE_KINDS = new Set<EntityKind>(["pc", "npc", "creature"]);
const ACTIVITY_ENTITY_KIND: EntityKind = "activity";

export function isActivityKind(kind: EntityKind): kind is "activity" {
  return kind === ACTIVITY_ENTITY_KIND;
}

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
    prompt: freeform.prompt ?? "",
    description: freeform.description ?? "",
    generationTags: freeform.generationTags ?? [],
    visibility: freeform.visibility ?? "all",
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


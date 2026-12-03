import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { parseFormula } from "../rules/dice.ts";
import { EffectBodySchema, GridSchema, LocationSchema, MapBackgroundSchema, StepAtomSchema, zodDetail } from "../state.ts";
import { MAP_KINDS, type Command, type CommandEnvelope } from "../types.ts";

const IdSchema = z.string().min(1);

export const PatchSchema = z
  .object({
    op: z.enum(["set", "delete"]),
    path: z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).min(1),
    value: z.unknown().optional(),
  })
  .strict()
  .superRefine((patch, ctx) => {
    if (patch.op === "set" && !Object.prototype.hasOwnProperty.call(patch, "value")) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "set patch requires value" });
    }
  });

const NotesWhich = z.enum(["public", "gm", "persona"]);

const FreeformSchema = z
  .object({
    name: z.string().min(1).max(200),
    kind: z.enum(["pc", "npc", "creature", "item", "feature"]),
    location: LocationSchema.optional(),
    notes: z
      .object({
        public: z.string(),
        gm: z.string(),
      })
      .strict()
      .optional(),
    persona: z.string().optional(),
    prompt: z.string().optional(),
    description: z.string().optional(),
    generationTags: z.array(z.string().min(1)).optional(),
    visibility: z.enum(["all", "gm"]).optional(),
    controller: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("player"), playerId: z.string().min(1) }).strict(),
        z.object({ kind: z.literal("gm") }).strict(),
      ])
      .optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
    templateId: z.string().min(1).optional(),
    templateVersion: z.number().int().positive().optional(),
  })
  .strict();

export const SayCommandSchema = z
  .object({
    kind: z.literal("say"),
    speaker: z.union([z.literal("gm"), IdSchema]),
    text: z.string().min(1).max(4000),
  })
  .strict();

export const NarrateCommandSchema = z
  .object({
    kind: z.literal("narrate"),
    text: z.string().min(1).max(8000),
  })
  .strict();

export const RollCommandSchema = z
  .object({
    kind: z.literal("roll"),
    formula: z
      .string()
      .min(1)
      .max(100)
      .refine((formula) => parseFormula(formula).ok, (formula) => ({
        message: parseFormula(formula).ok ? "ok" : (parseFormula(formula) as { ok: false; detail: string }).detail,
      })),
    label: z.string().max(200).optional(),
    visibility: z.enum(["all", "gm"]).optional(),
  })
  .strict();

export const RollCheckCommandSchema = z
  .object({
    kind: z.literal("rollCheck"),
    entity: IdSchema,
    stat: z.string().min(1).max(80),
    dc: z.number().finite().optional(),
    label: z.string().max(200).optional(),
  })
  .strict();

const AddEffectShorthand = z
  .object({
    slug: z.string().min(1),
    value: z.number().finite().optional(),
  })
  .strict();

const AddEffectTemplate = z
  .object({
    templateId: z.string().min(1),
    value: z.number().finite().optional(),
  })
  .strict();

export const AddEffectCommandSchema = z
  .object({
    kind: z.literal("addEffect"),
    target: IdSchema,
    effect: z.union([EffectBodySchema, AddEffectShorthand, AddEffectTemplate]),
  })
  .strict();

export const RemoveEffectCommandSchema = z
  .object({
    kind: z.literal("removeEffect"),
    target: IdSchema,
    effectId: IdSchema,
  })
  .strict();

const NarrativeCommandFields = {
  prompt: z.string().optional(),
  description: z.string().optional(),
  generationTags: z.array(z.string().min(1)).optional(),
  visibility: z.enum(["all", "gm"]).optional(),
  generated: z.boolean().optional(),
};

export const CreateMapCommandSchema = z
  .object({
    kind: z.literal("createMap"),
    parentMapId: IdSchema.optional(),
    name: z.string().min(1).max(200),
    mapKind: z.enum(MAP_KINDS),
    grid: GridSchema.optional(),
    background: MapBackgroundSchema.optional(),
    ...NarrativeCommandFields,
  })
  .strict();

export const EditMapCommandSchema = z
  .object({
    kind: z.literal("editMap"),
    mapId: IdSchema,
    patch: z.array(PatchSchema).min(1),
  })
  .strict();

const LinkFailureCommandSchema = z
  .object({
    attempt: z.number().int().positive().max(20),
    kind: z.string().min(1).max(40),
  })
  .strict();

const LinkMeta = {
  reason: z.string().min(1).max(200).optional(),
  model: z.string().min(1).max(200).optional(),
  attempt: z.number().int().positive().max(20).optional(),
  fallback: z.boolean().optional(),
  failures: z.array(LinkFailureCommandSchema).max(8).optional(),
};

export const MoveMapCommandSchema = z
  .object({
    kind: z.literal("moveMap"),
    mapId: IdSchema,
    newParent: IdSchema,
    ...LinkMeta,
  })
  .strict();

export const SetWorldMapCommandSchema = z
  .object({
    kind: z.literal("setWorldMap"),
    mapId: IdSchema,
  })
  .strict();

export const RevealCommandSchema = z
  .object({
    kind: z.literal("reveal"),
    id: IdSchema,
  })
  .strict();

export const SpawnEntityCommandSchema = z
  .object({
    kind: z.literal("spawnEntity"),
    from: z.union([
      z.object({ templateId: z.string().min(1) }).strict(),
      z.object({ freeform: FreeformSchema }).strict(),
    ]),
    at: LocationSchema,
    name: z.string().min(1).max(200).optional(),
    side: z.string().min(1).max(80).optional(),
    ...NarrativeCommandFields,
  })
  .strict();

export const RemoveEntityCommandSchema = z
  .object({
    kind: z.literal("removeEntity"),
    id: IdSchema,
  })
  .strict();

export const MoveEntityCommandSchema = z
  .object({
    kind: z.literal("moveEntity"),
    id: IdSchema,
    to: LocationSchema,
  })
  .strict();

export const EditNotesCommandSchema = z
  .object({
    kind: z.literal("editNotes"),
    id: IdSchema,
    which: NotesWhich,
    text: z.string().max(20000),
  })
  .strict();

export const SetFieldCommandSchema = z
  .object({
    kind: z.literal("setField"),
    id: IdSchema,
    path: z.string().min(1),
    value: z.unknown(),
    reason: z.string().max(500).optional(),
  })
  .strict();

export const KillEntityCommandSchema = z
  .object({
    kind: z.literal("killEntity"),
    id: IdSchema,
  })
  .strict();

export const PinCommandSchema = z
  .object({
    kind: z.literal("pin"),
    id: IdSchema,
    path: z.string().min(1),
  })
  .strict();

export const UnpinCommandSchema = z
  .object({
    kind: z.literal("unpin"),
    id: IdSchema,
    path: z.string().min(1),
  })
  .strict();

export const StartActivityCommandSchema = z
  .object({
    kind: z.literal("startActivity"),
    activity: z.string().min(1).refine((value) => value !== "command", { message: "command is not an activity kind" }),
    actor: IdSchema,
    targets: z.array(IdSchema),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const DamageCommandSchema = z
  .object({
    kind: z.literal("damage"),
    target: IdSchema,
    formula: z.string().min(1).max(100).optional(),
    amount: z.number().finite().nonnegative().optional(),
    type: z.string().min(1).max(40),
    nonlethal: z.boolean().optional(),
  })
  .strict();

export const HealCommandSchema = z
  .object({
    kind: z.literal("heal"),
    target: IdSchema,
    formula: z.string().min(1).max(100).optional(),
    amount: z.number().finite().nonnegative().optional(),
  })
  .strict();

const DecisionAnswerSchema = z.union([
  z.object({ optionId: z.string().min(1) }).strict(),
  z.object({ steps: z.array(StepAtomSchema).min(1) }).strict(),
]);

export const ResolveDecisionCommandSchema = z
  .object({
    kind: z.literal("resolveDecision"),
    rootSeq: z.number().int().nonnegative().optional(),
    decisionId: z.string().min(1).optional(),
    answer: DecisionAnswerSchema,
  })
  .strict();

export const CancelActionCommandSchema = z
  .object({
    kind: z.literal("cancelAction"),
    activityId: IdSchema.optional(),
    rootSeq: z.number().int().nonnegative().optional(),
  })
  .strict();

export const StartEncounterCommandSchema = z
  .object({
    kind: z.literal("startEncounter"),
    mapId: IdSchema,
    participants: z.array(IdSchema).min(1),
  })
  .strict();

export const EndEncounterCommandSchema = z.object({ kind: z.literal("endEncounter") }).strict();

export const ProposeCommandSchema = z
  .object({
    kind: z.literal("propose"),
    items: z.array(z.lazy(() => CommandSchema)).min(1),
    rationale: z.string().min(1).max(4000),
    basisSeq: z.number().int().nonnegative(),
  })
  .strict();

export const AssistantNoteCommandSchema = z
  .object({
    kind: z.literal("assistantNote"),
    text: z.string().min(1).max(4000),
    refs: z.array(IdSchema).optional(),
  })
  .strict();

export const RunGeneratorCommandSchema = z
  .object({
    kind: z.literal("runGenerator"),
    generatorId: z.string().min(1).max(200),
    parentMapId: IdSchema.optional(),
  })
  .strict();

export const CreateWorldCommandSchema = z
  .object({
    kind: z.literal("createWorld"),
    generatorId: z.string().min(1).max(200),
    seed: z.string().min(1).max(200).optional(),
  })
  .strict();

export const LinkWorldCommandSchema = z.object({ kind: z.literal("linkWorld") }).strict();

const LinkTypeSchema = z
  .string()
  .min(1)
  .max(40)
  .refine((value) => value !== "parent", { message: "parent is not a link type" });

export const AddLinkCommandSchema = z
  .object({
    kind: z.literal("addLink"),
    sourceId: IdSchema,
    type: LinkTypeSchema.optional(),
    targetId: IdSchema,
    reason: z.string().min(1).max(200),
    model: z.string().min(1).max(200).optional(),
    attempt: z.number().int().positive().max(20).optional(),
    fallback: z.boolean().optional(),
    failures: z.array(LinkFailureCommandSchema).max(8).optional(),
    placement: z.boolean().optional(),
  })
  .strict();

export const FlagLinkCommandSchema = z
  .object({
    kind: z.literal("flagLink"),
    id: IdSchema,
    flag: z.literal("noCandidate"),
    reason: z.string().min(1).max(200),
    model: z.string().min(1).max(200).optional(),
    attempt: z.number().int().positive().max(20).optional(),
    failures: z.array(LinkFailureCommandSchema).max(8).optional(),
  })
  .strict();

export const DetailItemCommandSchema = z.object({ kind: z.literal("detailItem"), id: IdSchema }).strict();

export const FillDetailsCommandSchema = z
  .object({
    kind: z.literal("fillDetails"),
    id: IdSchema,
    name: z.string().min(1).max(60).optional(),
    description: z.string().max(800).optional(),
    reason: z.string().min(1).max(200),
    model: z.string().min(1).max(200).optional(),
    attempt: z.number().int().positive().max(20).optional(),
    failures: z.array(LinkFailureCommandSchema).max(8).optional(),
    flag: z.literal("nameCollision").optional(),
    skipped: z.array(z.enum(["name", "description"])).max(2).optional(),
  })
  .strict();

const FeatureNameSchema = z.string().min(1).max(80);
const FeatureValueSchema = z.string().min(1).max(400);
const FeatureTagsSchema = z.array(z.string().min(1).max(40)).max(12);

export const AddFeatureCommandSchema = z
  .object({
    kind: z.literal("addFeature"),
    id: IdSchema,
    name: FeatureNameSchema,
    value: FeatureValueSchema,
    tags: FeatureTagsSchema.optional(),
  })
  .strict();

export const EditFeatureCommandSchema = z
  .object({
    kind: z.literal("editFeature"),
    id: IdSchema,
    featureId: IdSchema,
    name: FeatureNameSchema.optional(),
    value: FeatureValueSchema.optional(),
    tags: FeatureTagsSchema.optional(),
  })
  .strict();

export const RemoveFeatureCommandSchema = z
  .object({
    kind: z.literal("removeFeature"),
    id: IdSchema,
    featureId: IdSchema,
  })
  .strict();

export const PinFeatureCommandSchema = z
  .object({
    kind: z.literal("pinFeature"),
    id: IdSchema,
    featureId: IdSchema,
  })
  .strict();

export const RerollHostCommandSchema = z
  .object({
    kind: z.literal("rerollHost"),
    id: IdSchema,
  })
  .strict();

export const UndoCommandSchema = z.object({ kind: z.literal("undo") }).strict();

export const RewindCommandSchema = z
  .object({
    kind: z.literal("rewind"),
    toSeq: z.number().int().nonnegative(),
  })
  .strict();

export const CommandSchema: z.ZodType<Command, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    SayCommandSchema,
    NarrateCommandSchema,
    RollCommandSchema,
    RollCheckCommandSchema,
    CreateMapCommandSchema,
    EditMapCommandSchema,
    MoveMapCommandSchema,
    SetWorldMapCommandSchema,
    SpawnEntityCommandSchema,
    RemoveEntityCommandSchema,
    MoveEntityCommandSchema,
    EditNotesCommandSchema,
    SetFieldCommandSchema,
    KillEntityCommandSchema,
    AddEffectCommandSchema,
    RemoveEffectCommandSchema,
    StartActivityCommandSchema,
    DamageCommandSchema,
    HealCommandSchema,
    ResolveDecisionCommandSchema,
    CancelActionCommandSchema,
    z
      .object({
        kind: z.literal("override"),
        inner: CommandSchema,
        pin: z.boolean().optional(),
      })
      .strict(),
    PinCommandSchema,
    UnpinCommandSchema,
    RevealCommandSchema,
    UndoCommandSchema,
    RewindCommandSchema,
    StartEncounterCommandSchema,
    EndEncounterCommandSchema,
    ProposeCommandSchema,
    AssistantNoteCommandSchema,
    RunGeneratorCommandSchema,
    CreateWorldCommandSchema,
    LinkWorldCommandSchema,
    AddLinkCommandSchema,
    FlagLinkCommandSchema,
    DetailItemCommandSchema,
    FillDetailsCommandSchema,
    AddFeatureCommandSchema,
    EditFeatureCommandSchema,
    RemoveFeatureCommandSchema,
    PinFeatureCommandSchema,
    RerollHostCommandSchema,
  ]) as z.ZodType<Command, z.ZodTypeDef, unknown>,
);

const AiRoleSchema = z.string().refine((role) => role === "assistant" || role.startsWith("npc:"), {
  message: "role must be assistant or npc:<id>",
});

export const ActorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("gm") }).strict(),
  z.object({ kind: z.literal("player"), pcId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("ai"), role: AiRoleSchema }).strict(),
  z.object({ kind: z.literal("engine") }).strict(),
]);

export const VisibilitySchema = z.union([
  z.literal("all"),
  z.literal("gm"),
  z.object({ players: z.array(z.string().min(1)).min(1) }).strict(),
]);

export const CommandEnvelopeSchema = z
  .object({
    cmdId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
    source: z.enum(["engine", "ai", "player"]),
    actor: ActorSchema,
    command: CommandSchema,
    visibility: VisibilitySchema.default("all"),
    expectedVersion: z.number().int().nonnegative().optional(),
    causedBy: z.number().int().nonnegative().optional(),
  })
  .strict()
  .superRefine((envelope, ctx) => {
    const source = envelope.source;
    const actorKind = envelope.actor.kind;
    const ok =
      (source === "player" && (actorKind === "gm" || actorKind === "player")) ||
      (source === "ai" && actorKind === "ai") ||
      (source === "engine" && actorKind === "engine");
    if (!ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `source ${source} does not match actor ${actorKind}`,
        path: ["actor"],
      });
    }
  });

export function parseCommand(input: unknown): { ok: true; command: Command } | { ok: false; detail: string } {
  const parsed = CommandSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, detail: zodDetail(parsed.error) };
  }
  return { ok: true, command: parsed.data };
}

export function parseEnvelope(
  input: unknown,
): { ok: true; envelope: CommandEnvelope } | { ok: false; detail: string } {
  const parsed = CommandEnvelopeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, detail: zodDetail(parsed.error) };
  }
  return { ok: true, envelope: parsed.data as CommandEnvelope };
}

export const COMMAND_SCHEMAS = {
  say: SayCommandSchema,
  narrate: NarrateCommandSchema,
  roll: RollCommandSchema,
  rollCheck: RollCheckCommandSchema,
  createMap: CreateMapCommandSchema,
  editMap: EditMapCommandSchema,
  moveMap: MoveMapCommandSchema,
  setWorldMap: SetWorldMapCommandSchema,
  spawnEntity: SpawnEntityCommandSchema,
  removeEntity: RemoveEntityCommandSchema,
  moveEntity: MoveEntityCommandSchema,
  editNotes: EditNotesCommandSchema,
  setField: SetFieldCommandSchema,
  killEntity: KillEntityCommandSchema,
  addEffect: AddEffectCommandSchema,
  removeEffect: RemoveEffectCommandSchema,
  startActivity: StartActivityCommandSchema,
  damage: DamageCommandSchema,
  heal: HealCommandSchema,
  resolveDecision: ResolveDecisionCommandSchema,
  cancelAction: CancelActionCommandSchema,
  pin: PinCommandSchema,
  unpin: UnpinCommandSchema,
  reveal: RevealCommandSchema,
  undo: UndoCommandSchema,
  rewind: RewindCommandSchema,
  startEncounter: StartEncounterCommandSchema,
  endEncounter: EndEncounterCommandSchema,
  propose: ProposeCommandSchema,
  assistantNote: AssistantNoteCommandSchema,
  runGenerator: RunGeneratorCommandSchema,
  createWorld: CreateWorldCommandSchema,
  linkWorld: LinkWorldCommandSchema,
  addLink: AddLinkCommandSchema,
  flagLink: FlagLinkCommandSchema,
  detailItem: DetailItemCommandSchema,
  fillDetails: FillDetailsCommandSchema,
  addFeature: AddFeatureCommandSchema,
  editFeature: EditFeatureCommandSchema,
  removeFeature: RemoveFeatureCommandSchema,
  pinFeature: PinFeatureCommandSchema,
  rerollHost: RerollHostCommandSchema,
} as const;

function exportedSchema(schema: z.ZodTypeAny, name: string): object {
  const raw = zodToJsonSchema(schema, { name, $refStrategy: "none" }) as {
    definitions?: Record<string, object>;
  };
  return raw.definitions?.[name] ?? raw;
}

export function commandSchemaFor(kind: string): z.ZodTypeAny | undefined {
  if (kind === "override") {
    return z
      .object({
        kind: z.literal("override"),
        inner: CommandSchema,
        pin: z.boolean().optional(),
      })
      .strict();
  }
  return (COMMAND_SCHEMAS as Record<string, z.ZodTypeAny>)[kind];
}

/** JSON Schema for each command. Phase 2 tool definitions are generated from these, never hand-written. */
export function commandJsonSchemas(): Record<string, object> {
  const out: Record<string, object> = {};
  for (const [name, schema] of Object.entries(COMMAND_SCHEMAS)) {
    out[name] = exportedSchema(schema, name);
  }
  out["override"] = exportedSchema(
    z
      .object({
        kind: z.literal("override"),
        inner: z.object({ kind: z.string() }).passthrough(),
        pin: z.boolean().optional(),
      })
      .strict(),
    "override",
  );
  out["command"] = exportedSchema(z.object({ kind: z.string() }).passthrough(), "Command");
  return out;
}

/** Working codename. The public product name is TBD and must not use Paizo trademarks. */
export const CODENAME = "gm-engine" as const;

export const VERSION = "0.0.0";

export { canonicalJson, normalizeState } from "./canonical.ts";
export {
  CommandEnvelopeSchema,
  CommandSchema,
  commandJsonSchemas,
  parseCommand,
  parseEnvelope,
  parseSlash,
} from "./commands/index.ts";
export { ClientUpSchema, ServerDownSchema, parseClientUp, parseServerDown } from "./protocol.ts";
export type { ClientUp, ServerDown } from "./protocol.ts";
export {
  createEngineTrace,
  engineTracesCreated,
  resetEngineTracesCreated,
  TraceEntrySchema,
} from "./trace.ts";
export type { Trace, TraceEntry } from "./trace.ts";
export { applyDamage, execute } from "./execute.ts";
export type { ExecuteOptions } from "./execute.ts";
export { legalCommands } from "./legal.ts";
export type { LegalCommand } from "./legal.ts";
export { creatureFromTemplate, latestTemplate, shippedTemplates } from "./templates.ts";
export type { TemplateRecord, TemplateSource } from "./templates.ts";
export { MAX_STEP_DEPTH, MAX_STEPS_PER_ACTION } from "./rules/steps.ts";
export { RAISE_A_SHIELD, raiseAShieldEffect } from "./rules/core/raise-a-shield.ts";
export { SHIELD_BLOCK, shieldBlockEffect } from "./rules/core/shield-block.ts";
export { fold } from "./fold.ts";
export { mapChildren, nextLinkSeq } from "./map-tree.ts";
export { hardInvariants } from "./invariants.ts";
export {
  attributeNumber,
  attributeOf,
  effectValue,
  hasAttribute,
  hasEffect,
  isCreature,
  perceiversFor,
  resolveMapId,
} from "./location.ts";
export { applyInverseHistory, applyPatches } from "./patch.ts";
export { isPinnedPath, pathsConflict, PERMISSIONS, policy, SCOPE_CHECKS, SCOPE_NAMES } from "./policy.ts";
export { notesLint, STAT_NOTE_PATTERNS } from "./notes-lint.ts";
export { collidingNames, nameCollides, narrativeLocks, rejectedDetailName, skipReason, skippedNarrativeFields } from "./narrative.ts";
export type { PermissionActor, PermissionRow, ScopeCheck, ScopeName } from "./policy.ts";
export type { DescriptionLock, NameLock, NarrativeLocks } from "./narrative.ts";
export { degreeOf } from "./rules/check.ts";
export { parseFormula, rollDice } from "./rules/dice.ts";
export { effective } from "./rules/effective.ts";
export { hasTag } from "./rules/hooks.ts";
export { int, next, seedRng } from "./rules/rng.ts";
export { buildGeneratorCatalog, compileGeneratorYaml, loadGeneratorYaml } from "./generators/load.ts";
export { normalizeRun, parseRun } from "./generators/run-syntax.ts";
export { GENERATOR_DEPTH_LIMIT, QUOTA_REROLL_LIMIT } from "./generators/types.ts";
export type { GeneratorCatalog, GeneratorLoadError, GeneratorTable, RunSpec } from "./generators/types.ts";
export { generatorSummary, listWorldGenerators, WORLD_GENERATOR_TAG } from "./generators/world-catalog.ts";
export type { WorldGeneratorListing } from "./generators/world-catalog.ts";
export { initialWorldState, validateEntity, validateMapNode } from "./state.ts";
export {
  INITIAL_RNG,
  ACTIVITY_KINDS,
  COMMAND_KINDS,
  SCHEMA_VERSION,
  STANDARD_STATS,
  STEP_KINDS,
  WORLD_MAP_ID,
  cmdId,
  entityId,
  mapId,
  playerId,
} from "./types.ts";
export type {
  Actor,
  AiRole,
  Authority,
  Command,
  CommandEnvelope,
  CommandResult,
  CreatureFields,
  DecisionRequest,
  EffectInstance,
  EffectiveStat,
  Entity,
  EntityId,
  Encounter,
  GameEvent,
  Hook,
  LinkFailure,
  LinkReview,
  DetailFailure,
  DetailReview,
  FeatureAttribute,
  WorldLink,
  Location,
  MapId,
  MapNode,
  Modifier,
  Notes,
  Patch,
  CampaignPending,
  PendingAction,
  PolicyDecision,
  ProposalAcceptance,
  RejectReason,
  RewindDirective,
  RollRecord,
  RngState,
  SkippedWrite,
  Source,
  Step,
  StepAtom,
  Visibility,
  WorldState,
} from "./types.ts";

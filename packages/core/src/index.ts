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
export { applyDamage, execute } from "./execute.ts";
export { MAX_STEP_DEPTH, MAX_STEPS_PER_ACTION } from "./rules/steps.ts";
export {
  RAISE_A_SHIELD,
  TEST_FORTUNE,
  TEST_LOOP,
  TEST_MISFORTUNE,
  TEST_NAUSEATED,
  TEST_RULING,
  TEST_VENOM_BOLT,
  catalogEffectSlugs,
  instantiateRaiseAShield,
  instantiateTestEffect,
  instantiateTestNauseated,
} from "./rules/test-content.ts";
export { fold } from "./fold.ts";
export { hardInvariants } from "./invariants.ts";
export {
  effectValue,
  hasCondition,
  hasEffect,
  isCreature,
  perceiversFor,
  resolveMapId,
} from "./location.ts";
export { applyInverseHistory, applyPatches } from "./patch.ts";
export { isPinnedPath, pathsConflict, policy } from "./policy.ts";
export { degreeOf } from "./rules/check.ts";
export { CONDITIONS, instantiateCondition } from "./rules/conditions.ts";
export { parseFormula, rollDice } from "./rules/dice.ts";
export { effective } from "./rules/effective.ts";
export { int, next, seedRng } from "./rules/rng.ts";
export { initialWorldState, isLegacyPending, validateEntity, validateMapNode } from "./state.ts";
export {
  INITIAL_RNG,
  ACTIVITY_KINDS,
  SCHEMA_VERSION,
  STANDARD_STATS,
  WORLD_MAP_ID,
  cmdId,
  entityId,
  mapId,
  playerId,
} from "./types.ts";
export type {
  Actor,
  Authority,
  Command,
  CommandEnvelope,
  CommandResult,
  ConditionInstance,
  CreatureFields,
  DecisionRequest,
  EffectInstance,
  EffectiveStat,
  Entity,
  EntityId,
  Encounter,
  GameEvent,
  Hook,
  Location,
  MapId,
  MapNode,
  Modifier,
  Notes,
  Patch,
  CampaignPending,
  PendingAction,
  PolicyDecision,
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

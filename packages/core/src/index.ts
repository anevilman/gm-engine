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
} from "./commands/index.ts";
export { execute } from "./execute.ts";
export { fold } from "./fold.ts";
export { applySoftFixes, hardInvariants, nextSoftFix } from "./invariants.ts";
export { perceiversFor, resolveMapId } from "./location.ts";
export { applyInverseHistory, applyPatches } from "./patch.ts";
export { isPinnedPath, policy } from "./policy.ts";
export { initialWorldState, validateEntity, validateMapNode } from "./state.ts";
export {
  INITIAL_RNG,
  SCHEMA_VERSION,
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
  Entity,
  EntityId,
  Encounter,
  GameEvent,
  Location,
  MapId,
  MapNode,
  Notes,
  Patch,
  PolicyDecision,
  RejectReason,
  RewindDirective,
  Source,
  Visibility,
  WorldState,
} from "./types.ts";

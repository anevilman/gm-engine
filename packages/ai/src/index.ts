/**
 * Phase 2 assistant code. This package may depend on @gm-engine/core; core must never depend on it.
 * The linking pass calls ModelPort and applies commands. Replay and rewind never call the port.
 */
export { createLmStudioPort, lmStudioConfig } from "./ports/lmstudio.ts";
export type { LmStudioConfig, ModelCall, ModelFailureCode, ModelPort, ModelResult } from "./ports/types.ts";
export { matchesJsonSchema } from "./ports/schema.ts";
export { CANDIDATE_LIMIT, placementCandidateIds, trimCandidateIds } from "./linking/candidates.ts";
export { runLinkingPass } from "./linking/pass.ts";
export type { LinkApply, LinkProgress } from "./linking/pass.ts";
export { LINK_RULES } from "./linking/rules.ts";

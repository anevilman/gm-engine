import type { DraftWriter, Session } from "../draft.ts";
import type { FortuneMode } from "./hooks.ts";
import type { RejectReason, Step, StepAtom, StepKind, WorldState } from "../types.ts";
import { z } from "zod";

export const DefaultStepOutput = z.object({ ok: z.literal(true) }).passthrough();

export interface StepRunCtx {
  session: Session;
  writer: DraftWriter;
  actor: string;
  step: Step;
  stepId: string;
  activityId: string;
  depth: number;
  rootSeq: number;
  fortune: FortuneMode;
}

export interface ResolveOk {
  ok: true;
  type: string;
  payload: unknown;
  output?: unknown;
  perceiverIds: string[];
  actorEntityId?: string;
  push?: Step[];
  afterCommit?: () => void;
  emitted?: boolean;
}

export type ResolveResult = ResolveOk | { ok: false; reason: RejectReason; detail: string };

export interface StepDef {
  kind: string;
  paramsSchema?: z.ZodType;
  output: z.ZodType;
  validate?: (atom: StepAtom, bounds?: Record<string, unknown>) => string | null;
  preconditions?: (state: WorldState, actor: string, step: Step) => { ok: true } | { ok: false; why: string };
  run: (ctx: StepRunCtx) => ResolveResult;
}

/** `kind` must be a member of STEP_KINDS, so a typo fails tsc as well as the registry check. */
export function defineStep(def: StepDef & { kind: StepKind }): StepDef {
  return def;
}

export function rejectHalt(reason: RejectReason, detail: string): { ok: false; reason: RejectReason; detail: string } {
  return { ok: false, reason, detail };
}

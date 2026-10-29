import type { DraftWriter, Session } from "../draft.ts";
import type { FortuneMode } from "./hooks.ts";
import type { RejectReason, Step, StepAtom, StepKind, WorldState } from "../types.ts";
import type { z } from "zod";

export interface StepRunCtx {
  session: Session;
  writer: DraftWriter;
  actor: string;
  step: Step;
  rootSeq: number;
  fortune: FortuneMode;
}

export interface ResolveOk {
  ok: true;
  type: string;
  payload: unknown;
  outcome?: import("../types.ts").Degree;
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

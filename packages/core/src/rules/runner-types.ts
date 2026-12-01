import type { DraftWriter } from "../draft.ts";
import type { Actor, Authority, RejectReason, Source } from "../types.ts";

export const MAX_STEPS_PER_ACTION = 200;
export const MAX_STEP_DEPTH = 16;

export type QueueHalt = { ok: true; paused: boolean } | { ok: false; reason: RejectReason; detail: string };

export interface QueueOpts {
  actor: string;
  rootSeq: number;
  wrapRoot?: { type: string; payload: unknown; perceiverMapIds: string[]; actorEntityId?: string };
  /** Patches on the root event, before the activity entity is written. */
  beforeRoot?: (writer: DraftWriter) => void;
  causedBy?: number;
  cancelOnPreFail?: boolean;
  rootSource?: Source;
  rootActor?: Actor;
  rootAuthority?: Authority;
}

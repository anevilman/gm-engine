import { isPinnedPath } from "./policy.ts";
import { applyPatches, recordDelete, recordSet } from "./patch.ts";
import { tracing, type Trace } from "./trace.ts";
import type {
  Actor,
  Authority,
  Patch,
  RollRecord,
  SkippedWrite,
  Source,
  WorldState,
} from "./types.ts";

export interface EventDraft {
  type: string;
  payload: unknown;
  patches: Patch[];
  inversePatches: Patch[];
  source: Source;
  actor: Actor;
  authority: Authority;
  dice: RollRecord[] | null;
  skipped: SkippedWrite[];
  perceiverMapIds: string[];
  actorEntityId?: string;
  eventCmdId: string;
  causedBy?: number;
}

/**
 * Records patches against a working state. `engineSet` skips a pinned path
 * (unless this writer is an override) and notes it instead of rejecting.
 */
export class DraftWriter {
  patches: Patch[] = [];
  inversePatches: Patch[] = [];
  skipped: SkippedWrite[] = [];
  warnings: string[] = [];
  dice: RollRecord[] | null = null;
  working: WorldState;

  constructor(
    state: WorldState,
    readonly asOverride: boolean,
  ) {
    this.working = state;
  }

  set(path: (string | number)[], value: unknown): void {
    const recorded = recordSet(this.working, path, value);
    this.patches.push(recorded.patch);
    this.inversePatches.push(recorded.inverse);
    this.working = applyPatches(this.working, [recorded.patch]);
  }

  del(path: (string | number)[]): boolean {
    const recorded = recordDelete(this.working, path);
    if (!recorded) {
      return false;
    }
    this.patches.push(recorded.patch);
    this.inversePatches.push(recorded.inverse);
    this.working = applyPatches(this.working, [recorded.patch]);
    return true;
  }

  /**
   * Engine write of an entity field. Relative path uses the same form as pins
   * (`fields.hp`, `fields.effects`, `location`). Returns false when skipped.
   */
  engineSet(entityId: string, relPath: string, value: unknown, note: string): boolean {
    const parts = relPath.split(".");
    if (this.asOverride || !isPinnedPath(this.working, entityId, relPath)) {
      this.set(["entities", entityId, ...parts], value);
      return true;
    }
    this.skipped.push({ path: relPath, reason: "pinned", note });
    return false;
  }

  setDice(dice: RollRecord[]): void {
    this.dice = dice;
  }

  snapshot(): Pick<EventDraft, "patches" | "inversePatches" | "dice" | "skipped"> {
    return {
      patches: this.patches,
      inversePatches: this.inversePatches,
      dice: this.dice,
      skipped: this.skipped,
    };
  }
}

/**
 * Accumulates event drafts for one command. Consequence helpers and the step
 * queue share this so every write goes through `engineSet`.
 */
export class Session {
  working: WorldState;
  drafts: EventDraft[] = [];
  warnings: string[] = [];
  private consequenceN = 0;
  private stepN = 0;

  constructor(
    readonly cmdId: string,
    state: WorldState,
    readonly asOverride: boolean,
    readonly trace?: Trace,
    /** Proposal event seq when this command carries out an acceptance. Stamped on the root event. */
    readonly causedBy?: number,
  ) {
    this.working = state;
  }

  begin(): DraftWriter {
    return new DraftWriter(this.working, this.asOverride);
  }

  nextConsequenceId(): string {
    this.consequenceN += 1;
    return `${this.cmdId}:c${this.consequenceN}`;
  }

  nextStepEventId(): string {
    this.stepN += 1;
    return `${this.cmdId}:s${this.stepN}`;
  }

  nextDecisionId(): string {
    this.stepN += 1;
    return `${this.cmdId}:d${this.stepN}`;
  }

  commit(
    writer: DraftWriter,
    meta: {
      type: string;
      payload: unknown;
      eventCmdId: string;
      perceiverMapIds: string[];
      actorEntityId?: string;
      source?: Source;
      actor?: Actor;
      authority?: Authority;
      causedBy?: number;
    },
  ): void {
    this.working = writer.working;
    this.warnings.push(...writer.warnings);
    const snap = writer.snapshot();
    const draft: EventDraft = {
      type: meta.type,
      payload: meta.payload,
      patches: snap.patches,
      inversePatches: snap.inversePatches,
      source: meta.source ?? "engine",
      actor: meta.actor ?? { kind: "engine" },
      authority: meta.authority ?? "engine",
      dice: snap.dice,
      skipped: snap.skipped,
      perceiverMapIds: uniqueIds(meta.perceiverMapIds),
      eventCmdId: meta.eventCmdId,
    };
    if (meta.actorEntityId !== undefined) {
      draft.actorEntityId = meta.actorEntityId;
    }
    if (meta.causedBy !== undefined) {
      draft.causedBy = meta.causedBy;
    }
    this.drafts.push(draft);
    if (this.trace !== undefined && snap.dice && snap.dice.length > 0 && tracing(this.trace)) {
      for (const roll of snap.dice) {
        this.trace.record({
          kind: "roll",
          formula: roll.formula,
          faces: [...roll.faces],
          total: roll.total,
          ...(roll.dc !== undefined ? { dc: roll.dc } : {}),
          ...(roll.degree !== undefined ? { degree: roll.degree } : {}),
        });
      }
    }
  }
}

function uniqueIds(ids: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (id && !out.includes(id)) {
      out.push(id);
    }
  }
  return out;
}

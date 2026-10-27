import { isPinnedPath } from "./policy.ts";
import { applyPatches, recordDelete, recordSet } from "./patch.ts";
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

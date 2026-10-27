import { normalizeState } from "./canonical.ts";
import { applyPatches } from "./patch.ts";
import type { GameEvent, WorldState } from "./types.ts";

/** Replay patches in order. Rolls are not re-rolled; dice on events are ignored. */
export function fold(initial: WorldState, events: readonly GameEvent[]): WorldState {
  let state = initial;
  for (const event of events) {
    state = applyPatches(state, event.patches);
    state = { ...state, version: event.seq };
  }
  return normalizeState(state);
}

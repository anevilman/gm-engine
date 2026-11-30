import { isPinnedPath } from "./policy.ts";
import type { WorldState } from "./types.ts";

/** Why the detail pass must not write `name`. `filled` is a non-blank generated name. */
export type NameLock = "open" | "filled" | "nameFromGm" | "pinned";

/** Why the detail pass must not write `description`. An open description may be extended. */
export type DescriptionLock = "open" | "descriptionFromGm" | "pinned";

export interface NarrativeLocks {
  name: NameLock;
  description: DescriptionLock;
}

/**
 * Narrative fields the detail pass may write.
 * A GM name (`nameFromGm`) or a pin wins over a blank.
 * A non-blank generated name stays (`filled`) and is not a skip note.
 * A GM description (`descriptionFromGm`) or a description pin is not extended.
 */
export function narrativeLocks(state: WorldState, id: string): NarrativeLocks | undefined {
  const map = state.maps[id];
  const entity = state.entities[id];
  if (map) {
    return locksOf(state, id, map.name, map.nameFromGm, map.descriptionFromGm, false);
  }
  if (!entity || entity.kind === "activity") {
    return undefined;
  }
  return locksOf(state, id, entity.name, entity.nameFromGm, entity.descriptionFromGm, true);
}

function locksOf(
  state: WorldState,
  id: string,
  name: string,
  nameFromGm: true | undefined,
  descriptionFromGm: true | undefined,
  pinsApply: boolean,
): NarrativeLocks {
  let nameLock: NameLock = "open";
  if (nameFromGm) {
    nameLock = "nameFromGm";
  } else if (pinsApply && isPinnedPath(state, id, "name")) {
    nameLock = "pinned";
  } else if (name.trim().length > 0) {
    nameLock = "filled";
  }
  let description: DescriptionLock = "open";
  if (descriptionFromGm) {
    description = "descriptionFromGm";
  } else if (pinsApply && isPinnedPath(state, id, "description")) {
    description = "pinned";
  }
  return { name: nameLock, description };
}

/** Fields a skip note records. A merely filled name is not a skip. */
export function skippedNarrativeFields(locks: NarrativeLocks): ("name" | "description")[] {
  const skipped: ("name" | "description")[] = [];
  if (locks.name === "nameFromGm" || locks.name === "pinned") {
    skipped.push("name");
  }
  if (locks.description !== "open") {
    skipped.push("description");
  }
  return skipped;
}

export function skipReason(locks: NarrativeLocks): string {
  const parts: string[] = [];
  if (locks.name === "nameFromGm") {
    parts.push("GM name");
  } else if (locks.name === "pinned") {
    parts.push("pinned name");
  }
  if (locks.description === "descriptionFromGm") {
    parts.push("GM description");
  } else if (locks.description === "pinned") {
    parts.push("pinned description");
  }
  return parts.length > 0 ? `skipped ${parts.join(", ")}` : "skipped";
}

/** A new description may add text. It must still contain the old text. */
export function descriptionExtends(previous: string, next: string): boolean {
  if (previous.trim().length === 0) {
    return true;
  }
  return next.startsWith(previous) || next.includes(previous);
}

/** Case-insensitive, trimmed. Blank names do not count. The item's own name does not collide with itself. */
export function collidingNames(state: WorldState, id: string, name: string): string[] {
  const key = name.trim().toLowerCase();
  if (key.length === 0) {
    return [];
  }
  const found: string[] = [];
  const consider = (otherId: string, otherName: string) => {
    if (otherId === id) {
      return;
    }
    const trimmed = otherName.trim();
    if (trimmed.length === 0 || trimmed.toLowerCase() !== key) {
      return;
    }
    if (!found.includes(trimmed)) {
      found.push(trimmed);
    }
  };
  for (const map of Object.values(state.maps)) {
    consider(map.id, map.name);
  }
  for (const entity of Object.values(state.entities)) {
    consider(entity.id, entity.name);
  }
  return found;
}

export function nameCollides(state: WorldState, id: string, name: string): boolean {
  return collidingNames(state, id, name).length > 0;
}

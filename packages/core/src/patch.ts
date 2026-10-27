import type { Patch } from "./types.ts";

const BLOCKED = new Set(["__proto__", "prototype", "constructor"]);

export interface PathLookup {
  exists: boolean;
  value: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function segmentBlocked(segment: string | number): boolean {
  return typeof segment === "string" && BLOCKED.has(segment);
}

export function getPath(root: unknown, path: readonly (string | number)[]): PathLookup {
  let cursor: unknown = root;
  for (const segment of path) {
    if (segmentBlocked(segment) || cursor === null || typeof cursor !== "object") {
      return { exists: false, value: undefined };
    }
    if (Array.isArray(cursor)) {
      if (typeof segment !== "number" || segment < 0 || segment >= cursor.length) {
        return { exists: false, value: undefined };
      }
      cursor = cursor[segment];
      continue;
    }
    const record = cursor as Record<string, unknown>;
    const key = String(segment);
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return { exists: false, value: undefined };
    }
    cursor = record[key];
  }
  return { exists: true, value: structuredClone(cursor) };
}

function applyOne(root: unknown, patch: Patch): void {
  if (patch.path.length === 0) {
    throw new Error("empty patch path");
  }
  if (patch.path.some((segment) => segmentBlocked(segment))) {
    throw new Error("blocked patch path");
  }
  let cursor: unknown = root;
  for (let i = 0; i < patch.path.length - 1; i += 1) {
    const segment = patch.path[i];
    if (segment === undefined) {
      throw new Error("empty path segment");
    }
    const next = patch.path[i + 1];
    if (!isRecord(cursor) && !Array.isArray(cursor)) {
      throw new Error("patch walked into a non-container");
    }
    const key = segment;
    const container = cursor as Record<string, unknown> & unknown[];
    const present = Array.isArray(container)
      ? typeof key === "number" && key >= 0 && key < container.length
      : Object.prototype.hasOwnProperty.call(container, String(key));
    if (!present || container[key as never] === null || typeof container[key as never] !== "object") {
      container[key as never] = typeof next === "number" ? [] : {};
    }
    cursor = container[key as never];
  }
  const last = patch.path[patch.path.length - 1];
  if (last === undefined || cursor === null || typeof cursor !== "object") {
    throw new Error("patch parent missing");
  }
  const parent = cursor as Record<string, unknown> & unknown[];
  if (patch.op === "delete") {
    if (Array.isArray(parent)) {
      if (typeof last === "number") {
        parent.splice(last, 1);
      }
      return;
    }
    delete parent[String(last)];
    return;
  }
  parent[last as never] = structuredClone(patch.value);
}

/** Apply JSON-patch-like ops. Does not mutate `state`. */
export function applyPatches<T>(state: T, patches: readonly Patch[]): T {
  const next = structuredClone(state);
  for (const patch of patches) {
    applyOne(next, patch);
  }
  return next;
}

export interface RecordedPatch {
  patch: Patch;
  inverse: Patch;
}

/** Record a set and its inverse against the current value. */
export function recordSet(state: unknown, path: (string | number)[], value: unknown): RecordedPatch {
  const current = getPath(state, path);
  const patch: Patch = { op: "set", path, value: structuredClone(value) };
  const inverse: Patch = current.exists
    ? { op: "set", path, value: current.value }
    : { op: "delete", path };
  return { patch, inverse };
}

export function recordDelete(state: unknown, path: (string | number)[]): RecordedPatch | null {
  const current = getPath(state, path);
  if (!current.exists) {
    return null;
  }
  return {
    patch: { op: "delete", path },
    inverse: { op: "set", path, value: current.value },
  };
}

/**
 * Undo events newest-first by applying each event's inverse patches in reverse.
 * Inverse patches are stored parallel to the forward patches (not pre-reversed).
 */
export function applyInverseHistory<T extends { version: number }>(
  state: T,
  removedOldestFirst: readonly { inversePatches: readonly Patch[] }[],
  toSeq: number,
): T {
  let cursor = state;
  for (let i = removedOldestFirst.length - 1; i >= 0; i -= 1) {
    const event = removedOldestFirst[i];
    if (!event) {
      continue;
    }
    const reversed = [...event.inversePatches].reverse();
    cursor = applyPatches(cursor, reversed);
  }
  return { ...cursor, version: toSeq };
}

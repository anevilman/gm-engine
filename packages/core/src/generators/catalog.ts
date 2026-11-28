import type { DraftWriter } from "../draft.ts";
import type { RejectReason } from "../types.ts";
import type { GeneratorCatalog } from "./types.ts";

let active: GeneratorCatalog | null = null;

/** Catalog the in-flight generator command installed. Steps read it here. */
export function currentGeneratorCatalog(): GeneratorCatalog | null {
  return active;
}

export function useGeneratorCatalog<T>(catalog: GeneratorCatalog, fn: () => T): T {
  const previous = active;
  active = catalog;
  try {
    return fn();
  } finally {
    active = previous;
  }
}

/** Called once, after the root entry of a top-level roll is placed and before its runs. */
export type PlacedRootHook = (
  writer: DraftWriter,
  placed: { id: string; output: "map" | "entity" },
) => { ok: true } | { ok: false; reason: RejectReason; detail: string };

let placedRoot: PlacedRootHook | null = null;

export function currentPlacedRootHook(): PlacedRootHook | null {
  return placedRoot;
}

export function usePlacedRoot<T>(hook: PlacedRootHook, fn: () => T): T {
  const previous = placedRoot;
  placedRoot = hook;
  try {
    return fn();
  } finally {
    placedRoot = previous;
  }
}

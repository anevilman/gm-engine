import type { GeneratorCatalog } from "./types.ts";

let active: GeneratorCatalog | null = null;

/** Catalog the in-flight `runGenerator` command installed. Steps read it here. */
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

/**
 * Pure registry builder. Registration is by the exported `kind`, never by path.
 * Called at module load of `registry.generated.ts` so a mismatch fails the build.
 */
export interface RegistryEntry<D extends { kind: string }> {
  def: D;
  source: string;
}

export function buildRegistry<D extends { kind: string }>(
  entries: readonly RegistryEntry<D>[],
  expectedKinds: readonly string[],
): Map<string, D> {
  const sources = new Map<string, string>();
  for (const entry of entries) {
    const prev = sources.get(entry.def.kind);
    if (prev !== undefined) {
      throw new Error(`duplicate kind "${entry.def.kind}" in ${prev} and ${entry.source}`);
    }
    sources.set(entry.def.kind, entry.source);
  }
  for (const kind of expectedKinds) {
    if (!sources.has(kind)) {
      throw new Error(`missing handler for kind "${kind}"`);
    }
  }
  for (const [kind, source] of sources) {
    if (!expectedKinds.includes(kind)) {
      throw new Error(`unknown kind "${kind}" in ${source}`);
    }
  }
  const out = new Map<string, D>();
  for (const entry of entries) {
    out.set(entry.def.kind, entry.def);
  }
  return out;
}

let stepRegistry: Map<string, { kind: string }> | null = null;
let commandRegistry: Map<string, { kind: string }> | null = null;
let hookRegistry: Map<string, { kind: string }> | null = null;
let beforeOpRegistry: Map<string, { kind: string }> | null = null;
let placeholderRegistry: Map<string, { kind: string }> | null = null;
let activityRegistry: Map<string, { kind: string }> | null = null;

export function installRegistries(installed: {
  steps: Map<string, { kind: string }>;
  commands: Map<string, { kind: string }>;
  hooks: Map<string, { kind: string }>;
  beforeOps: Map<string, { kind: string }>;
  placeholders: Map<string, { kind: string }>;
  activities: Map<string, { kind: string }>;
}): void {
  stepRegistry = installed.steps;
  commandRegistry = installed.commands;
  hookRegistry = installed.hooks;
  beforeOpRegistry = installed.beforeOps;
  placeholderRegistry = installed.placeholders;
  activityRegistry = installed.activities;
}

function requireMap<T>(map: Map<string, T> | null, label: string): Map<string, T> {
  if (!map) {
    throw new Error(`${label} registry is not installed`);
  }
  return map;
}

export function getStepRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(stepRegistry as Map<string, T> | null, "step");
}

export function getCommandRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(commandRegistry as Map<string, T> | null, "command");
}

export function getHookRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(hookRegistry as Map<string, T> | null, "hook");
}

export function getBeforeOpRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(beforeOpRegistry as Map<string, T> | null, "before-op");
}

export function getPlaceholderRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(placeholderRegistry as Map<string, T> | null, "placeholder");
}

export function getActivityRegistry<T extends { kind: string }>(): Map<string, T> {
  return requireMap(activityRegistry as Map<string, T> | null, "activity");
}

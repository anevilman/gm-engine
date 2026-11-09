import type { ActivityDef } from "../rules/activity-def.ts";
import { installFixtureEffects } from "../rules/effects.ts";
import { buildRegistry, installRegistries, snapshotRegistries } from "../registry.ts";
import { instantiateTestEffect } from "./test-content.ts";
import child from "./activities/test-child.activity.ts";
import damage from "./activities/test-damage.activity.ts";
import engineSteps from "./activities/engine-steps.activity.ts";
import limit from "./activities/test-limit.activity.ts";
import ruling from "./activities/test-ruling.activity.ts";
import venom from "./activities/test-venom-bolt.activity.ts";

export const FIXTURE_ACTIVITIES: ActivityDef[] = [child, damage, engineSteps, limit, ruling, venom];

export function withTestActivities<T>(fixtures: readonly ActivityDef[], fn: () => T): T {
  const snap = snapshotRegistries();
  const entries = [
    ...[...snap.activities.values()].map((def) => ({ def, source: `shipped:${def.kind}` })),
    ...fixtures.map((def) => ({ def, source: `fixture:${def.kind}` })),
  ];
  const kinds = entries.map((entry) => entry.def.kind);
  installRegistries({
    ...snap,
    activities: buildRegistry(entries, kinds),
  });
  installFixtureEffects((id, slug, value, bearer) => instantiateTestEffect(id, slug, value, bearer));
  try {
    return fn();
  } finally {
    installRegistries(snap);
    installFixtureEffects(null);
  }
}

export function withAllTestActivities<T>(fn: () => T): T {
  return withTestActivities(FIXTURE_ACTIVITIES, fn);
}

let installed: ReturnType<typeof snapshotRegistries> | null = null;

export function installTestFixtures(): void {
  if (installed) {
    return;
  }
  installed = snapshotRegistries();
  const entries = [
    ...[...installed.activities.values()].map((def) => ({ def, source: `shipped:${def.kind}` })),
    ...FIXTURE_ACTIVITIES.map((def) => ({ def, source: `fixture:${def.kind}` })),
  ];
  installRegistries({
    ...installed,
    activities: buildRegistry(entries, entries.map((entry) => entry.def.kind)),
  });
  installFixtureEffects((id, slug, value, bearer) => instantiateTestEffect(id, slug, value, bearer));
}

export function restoreTestFixtures(): void {
  if (!installed) {
    return;
  }
  installRegistries(installed);
  installFixtureEffects(null);
  installed = null;
}

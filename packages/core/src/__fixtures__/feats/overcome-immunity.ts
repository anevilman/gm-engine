import type { EffectInstance } from "../../types.ts";

/** Test-only feat. A `before` hook on `applyImmunity` drops an immunity whose value is 1. */
export function overcomeImmunityEffect(id = "eff_overcome_immunity"): EffectInstance {
  return {
    id,
    slug: "overcome-immunity",
    kind: "feat",
    duration: { kind: "unlimited" },
    hooks: [{ kind: "before", on: "applyImmunity", reach: "self", op: { op: "reduceDamage", by: 1 } }],
  };
}

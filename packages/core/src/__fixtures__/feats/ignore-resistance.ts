import type { EffectInstance } from "../../types.ts";

/** Test-only feat. A `before` hook on `applyResistance` lowers each resistance candidate by 5. */
export function ignoreResistanceEffect(id = "eff_ignore_resistance"): EffectInstance {
  return {
    id,
    slug: "ignore-resistance",
    kind: "feat",
    duration: { kind: "unlimited" },
    hooks: [{ kind: "before", on: "applyResistance", reach: "self", op: { op: "reduceDamage", by: 5 } }],
  };
}

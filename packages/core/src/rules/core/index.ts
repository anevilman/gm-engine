import type { EffectInstance, Hook } from "../../types.ts";
import type { CoreRule } from "./core-rule.ts";
import backstabber from "./backstabber.rules.ts";
import damage from "./damage.rules.ts";
import dead from "./dead.rules.ts";
import doomed from "./doomed.rules.ts";
import dying from "./dying.rules.ts";
import encounterEnd from "./encounter-end.rules.ts";
import frightened from "./frightened.rules.ts";
import multipleAttackPenalty from "./multiple-attack-penalty.rules.ts";
import nonlethal from "./nonlethal.rules.ts";
import offGuard from "./off-guard.rules.ts";
import prone from "./prone.rules.ts";
import rangeIncrement from "./range-increment.rules.ts";
import shieldBroken from "./shield-broken.rules.ts";
import unconscious from "./unconscious.rules.ts";
import wounded from "./wounded.rules.ts";

const RULES: CoreRule[] = [
  dying,
  wounded,
  doomed,
  unconscious,
  dead,
  offGuard,
  prone,
  frightened,
  nonlethal,
  multipleAttackPenalty,
  rangeIncrement,
  backstabber,
  encounterEnd,
  damage,
  shieldBroken,
];

/** World effects loaded at campaign creation. Each slug is its own effect so one can be removed. */
export function coreWorldEffects(): EffectInstance[] {
  return RULES.map((rule) => ({
    id: `core_${rule.slug}`,
    slug: rule.slug,
    kind: "other" as const,
    duration: { kind: "unlimited" as const },
    hooks: JSON.parse(JSON.stringify(rule.hooks)) as Hook[],
  }));
}

export const CORE_RULE_SLUGS = RULES.map((rule) => rule.slug);

export { RAISE_A_SHIELD, raiseAShieldEffect } from "./raise-a-shield.ts";
export { SHIELD_BLOCK, shieldBlockEffect } from "./shield-block.ts";

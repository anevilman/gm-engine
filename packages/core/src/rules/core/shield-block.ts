import type { EffectInstance, Hook } from "../../types.ts";
import { RAISE_A_SHIELD, shieldUsableFields } from "./raise-a-shield.ts";

export const SHIELD_BLOCK = "shield-block";

/**
 * Shield Block feat (Player Core). The reaction is data on this effect.
 * It is live only while the bearer has Raise a Shield and a usable shield.
 * Taking it sets `shieldBlock` on the activity that rolled the damage.
 * `resolve-damage` reads that flag in `applyShieldBlock`. One reaction per
 * round is the repeat limit. Raise a Shield stays up.
 */
export function shieldBlockEffect(id: string): EffectInstance {
  const hooks: Hook[] = [
    {
      kind: "reaction",
      on: "rollDamage",
      label: "Shield Block",
      rulesText:
        "While your shield is raised, a reaction reduces the triggering physical damage by the shield's Hardness. You and the shield each take what remains. The shield stays raised. Player Core.",
      when: {
        self: "target",
        damageType: "physical",
        effect: { slug: RAISE_A_SHIELD, present: true },
        fields: shieldUsableFields(),
      },
      offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "shieldBlock", op: "set", value: true } }],
    },
  ];
  return {
    id,
    slug: SHIELD_BLOCK,
    kind: "feat",
    duration: { kind: "unlimited" },
    hooks,
  };
}

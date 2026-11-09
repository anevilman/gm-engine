import type { EffectInstance, Hook } from "../../types.ts";

export const RAISE_A_SHIELD = "raise-a-shield";

const RAISE_HOOKS: Hook[] = [
  { kind: "modifier", mod: { slug: RAISE_A_SHIELD, type: "circumstance", selector: "ac", value: 2 } },
  {
    kind: "reaction",
    on: "rollDamage",
    when: { self: "target", damageType: "physical" },
    label: "Shield Block",
    offer: [
      { kind: "adjustActivity", params: { activity: "$activity", field: "rollDamage.total", op: "sub", value: "$value" } },
      {
        kind: "applyDamage",
        params: { target: "$self", amount: "$remaining", type: "$damageType", path: "fields.shield.hp" },
      },
      { kind: "removeEffect", params: { target: "$self", slug: RAISE_A_SHIELD } },
    ],
  },
];

export function raiseAShieldEffect(id: string, hardness: number, bearer: string): EffectInstance {
  return {
    id,
    slug: RAISE_A_SHIELD,
    kind: "other",
    value: hardness,
    duration: { kind: "untilTurnStart", of: bearer },
    hooks: JSON.parse(JSON.stringify(RAISE_HOOKS)) as Hook[],
  };
}

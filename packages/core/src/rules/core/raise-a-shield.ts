import type { EffectInstance, Hook, HookWhen } from "../../types.ts";

export const RAISE_A_SHIELD = "raise-a-shield";

/**
 * A shield can grant its circumstance bonus only while it has HP above 0 and
 * above its Broken Threshold (a missing threshold passes), and neither broken
 * nor destroyed is set. Effect presence is the raised mark.
 */
export function shieldUsableFields(): NonNullable<HookWhen["fields"]> {
  return [
    { path: "fields.shield.hp.current", gt: 0 },
    { path: "fields.shield.hp.current", gtPath: "fields.shield.bt" },
    { path: "fields.attributes.shield-broken", present: false },
    { path: "fields.attributes.shield-destroyed", present: false },
  ];
}

export function raiseAShieldEffect(id: string, bearer: string): EffectInstance {
  const hooks: Hook[] = [
    {
      kind: "modifier",
      mod: { slug: RAISE_A_SHIELD, type: "circumstance", selector: "ac", value: 2 },
      when: { fields: shieldUsableFields() },
    },
  ];
  return {
    id,
    slug: RAISE_A_SHIELD,
    kind: "other",
    duration: { kind: "untilTurnStart", of: bearer },
    hooks,
  };
}

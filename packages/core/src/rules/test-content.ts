/**
 * M3/M3.2 fixtures. Hand-written data, not a spell system.
 * Slugs are prefixed `test-` except Raise a Shield (Remaster action name).
 */
import { CONDITIONS } from "./conditions.ts";
import type { EffectInstance, Hook } from "../types.ts";

export const TEST_VENOM_BOLT = "test-venom-bolt";
export const TEST_RULING = "test-ruling";
export const TEST_NAUSEATED = "test-nauseated";
export const RAISE_A_SHIELD = "raise-a-shield";
export const TEST_LOOP = "test-loop";
export const TEST_FORTUNE = "test-fortune";
export const TEST_MISFORTUNE = "test-misfortune";
export const TEST_REACT_A = "test-react-a";
export const TEST_REACT_B = "test-react-b";
export const TEST_SPAWN_CHILD = "test-spawn-child";
export const TEST_DOWNGRADE = "test-downgrade-crit";
export const TEST_RETARGET = "test-retarget";
export const TEST_CANCEL_PARENT = "test-cancel-parent";
export const TEST_WRITE_DEGREE_A = "test-write-degree-a";
export const TEST_WRITE_DEGREE_B = "test-write-degree-b";
export const TEST_REDIRECT_PARENT = "test-redirect-parent";

const NAUSEATED_HOOKS: Hook[] = [
  { kind: "modifier", mod: { slug: TEST_NAUSEATED, type: "status", selector: "all-checks", value: "-$value" } },
  { kind: "modifier", mod: { slug: TEST_NAUSEATED, type: "status", selector: "all-dcs", value: "-$value" } },
];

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

const LOOP_HOOKS: Hook[] = [
  {
    kind: "after",
    on: "addEffect",
    push: [{ kind: "addEffect", params: { target: "$self", effect: TEST_LOOP } }],
  },
];

const FORTUNE_HOOKS: Hook[] = [
  { kind: "before", on: "attackRoll", op: { op: "rollTwice", keep: "higher", tag: "fortune" } },
  { kind: "before", on: "savingThrow", op: { op: "rollTwice", keep: "higher", tag: "fortune" } },
];

const MISFORTUNE_HOOKS: Hook[] = [
  { kind: "before", on: "attackRoll", op: { op: "rollTwice", keep: "lower", tag: "misfortune" } },
  { kind: "before", on: "savingThrow", op: { op: "rollTwice", keep: "lower", tag: "misfortune" } },
];

const REACT_A_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "applyDamage",
    when: { self: "target" },
    label: "React A",
    offer: [{ kind: "heal", params: { target: "$self", amount: 1 } }],
  },
];

const REACT_B_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "applyDamage",
    when: { self: "target" },
    label: "React B",
    offer: [{ kind: "heal", params: { target: "$self", amount: 1 } }],
  },
];

const SPAWN_CHILD_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "target" },
    label: "Interrupt",
    offer: [
      {
        kind: "startActivity",
        params: { kind: "test-child", actor: "$actor", targets: [], parent: "$activity", params: { mode: "cancel" } },
      },
    ],
  },
];

const DOWNGRADE_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "target" },
    label: "Downgrade crit",
    offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "attackRoll.degree", op: "set", value: "success" } }],
  },
];

const RETARGET_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "actor" },
    label: "Retarget",
    offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "targets", op: "set", value: ["$target"] } }],
  },
];

const CANCEL_PARENT_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "target" },
    label: "Cancel",
    offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "cancelled", op: "set", value: true } }],
  },
];

const WRITE_DEGREE_A_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "target" },
    label: "Write A",
    offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "attackRoll.degree", op: "set", value: "failure" } }],
  },
];

const WRITE_DEGREE_B_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "actor" },
    label: "Write B",
    offer: [{ kind: "adjustActivity", params: { activity: "$activity", field: "attackRoll.degree", op: "set", value: "success" } }],
  },
];

const REDIRECT_PARENT_HOOKS: Hook[] = [
  {
    kind: "reaction",
    on: "attackRoll",
    when: { self: "target" },
    label: "Redirect",
    offer: [
      {
        kind: "startActivity",
        params: {
          kind: "test-child",
          actor: "$actor",
          targets: [],
          parent: "$activity",
          params: { mode: "redirect", redirectTo: ["ent_o"] },
        },
      },
    ],
  },
];

export function instantiateTestNauseated(id: string, value: number, sourceEntity?: string): EffectInstance {
  const effect: EffectInstance = {
    id,
    slug: TEST_NAUSEATED,
    kind: "other",
    value,
    duration: { kind: "unlimited" },
    hooks: JSON.parse(JSON.stringify(NAUSEATED_HOOKS)) as Hook[],
  };
  if (sourceEntity !== undefined) {
    effect.source = { entity: sourceEntity };
  }
  return effect;
}

export function instantiateRaiseAShield(id: string, hardness: number, bearer: string): EffectInstance {
  return {
    id,
    slug: RAISE_A_SHIELD,
    kind: "other",
    value: hardness,
    duration: { kind: "untilTurnStart", of: bearer },
    hooks: JSON.parse(JSON.stringify(RAISE_HOOKS)) as Hook[],
  };
}

const SIMPLE: Record<string, Hook[]> = {
  [TEST_LOOP]: LOOP_HOOKS,
  [TEST_FORTUNE]: FORTUNE_HOOKS,
  [TEST_MISFORTUNE]: MISFORTUNE_HOOKS,
  [TEST_REACT_A]: REACT_A_HOOKS,
  [TEST_REACT_B]: REACT_B_HOOKS,
  [TEST_SPAWN_CHILD]: SPAWN_CHILD_HOOKS,
  [TEST_DOWNGRADE]: DOWNGRADE_HOOKS,
  [TEST_RETARGET]: RETARGET_HOOKS,
  [TEST_CANCEL_PARENT]: CANCEL_PARENT_HOOKS,
  [TEST_WRITE_DEGREE_A]: WRITE_DEGREE_A_HOOKS,
  [TEST_WRITE_DEGREE_B]: WRITE_DEGREE_B_HOOKS,
  [TEST_REDIRECT_PARENT]: REDIRECT_PARENT_HOOKS,
};

export function instantiateTestEffect(id: string, slug: string, value?: number, bearer?: string): EffectInstance | null {
  if (slug === TEST_NAUSEATED) {
    return instantiateTestNauseated(id, value ?? 1, bearer);
  }
  if (slug === RAISE_A_SHIELD) {
    return instantiateRaiseAShield(id, value ?? 0, bearer ?? "");
  }
  const hooks = SIMPLE[slug];
  if (hooks) {
    return { id, slug, kind: "other", duration: { kind: "unlimited" }, hooks: JSON.parse(JSON.stringify(hooks)) as Hook[] };
  }
  return null;
}

export function isTestEffectSlug(slug: string): boolean {
  return instantiateTestEffect("x", slug) !== null;
}

export const TEST_EFFECT_SLUGS = [
  TEST_NAUSEATED,
  RAISE_A_SHIELD,
  TEST_LOOP,
  TEST_FORTUNE,
  TEST_MISFORTUNE,
  TEST_REACT_A,
  TEST_REACT_B,
  TEST_SPAWN_CHILD,
  TEST_DOWNGRADE,
  TEST_RETARGET,
  TEST_CANCEL_PARENT,
  TEST_WRITE_DEGREE_A,
  TEST_WRITE_DEGREE_B,
  TEST_REDIRECT_PARENT,
] as const;

export function catalogEffectSlugs(): string[] {
  return [...Object.keys(CONDITIONS), ...TEST_EFFECT_SLUGS];
}

export function normalizeSpellId(spell: string): string | null {
  const raw = spell.trim().toLowerCase();
  if (raw === "venom-bolt" || raw === TEST_VENOM_BOLT) {
    return TEST_VENOM_BOLT;
  }
  if (raw === "ruling" || raw === TEST_RULING) {
    return TEST_RULING;
  }
  return null;
}

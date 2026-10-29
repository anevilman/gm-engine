/**
 * M3 fixtures for the step queue. Hand-written data, not a spell system.
 * Slugs are prefixed `test-` except Raise a Shield (Remaster action name).
 */
import { CONDITIONS } from "./conditions.ts";
import type { EffectInstance, Hook, Step, StepAtom, StepKind } from "../types.ts";

export const TEST_VENOM_BOLT = "test-venom-bolt";
export const TEST_RULING = "test-ruling";
export const TEST_NAUSEATED = "test-nauseated";
export const RAISE_A_SHIELD = "raise-a-shield";
export const TEST_LOOP = "test-loop";
export const TEST_FORTUNE = "test-fortune";
export const TEST_MISFORTUNE = "test-misfortune";
export const TEST_REACT_A = "test-react-a";
export const TEST_REACT_B = "test-react-b";

const NAUSEATED_HOOKS: Hook[] = [
  { kind: "modifier", mod: { slug: TEST_NAUSEATED, type: "status", selector: "all-checks", value: "-$value" } },
  { kind: "modifier", mod: { slug: TEST_NAUSEATED, type: "status", selector: "all-dcs", value: "-$value" } },
];

const RAISE_HOOKS: Hook[] = [
  { kind: "modifier", mod: { slug: RAISE_A_SHIELD, type: "circumstance", selector: "ac", value: 2 } },
  {
    kind: "reaction",
    on: "applyDamage",
    when: { self: "target", damageType: "physical" },
    label: "Shield Block",
    offer: [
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
  { kind: "before", on: "check", op: { op: "rollTwice", keep: "higher", tag: "fortune" } },
];

const MISFORTUNE_HOOKS: Hook[] = [
  { kind: "before", on: "check", op: { op: "rollTwice", keep: "lower", tag: "misfortune" } },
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

export function instantiateTestEffect(id: string, slug: string, value?: number, bearer?: string): EffectInstance | null {
  if (slug === TEST_NAUSEATED) {
    return instantiateTestNauseated(id, value ?? 1, bearer);
  }
  if (slug === RAISE_A_SHIELD) {
    return instantiateRaiseAShield(id, value ?? 0, bearer ?? "");
  }
  if (slug === TEST_LOOP) {
    return {
      id,
      slug,
      kind: "other",
      duration: { kind: "unlimited" },
      hooks: JSON.parse(JSON.stringify(LOOP_HOOKS)) as Hook[],
    };
  }
  if (slug === TEST_FORTUNE) {
    return { id, slug, kind: "other", duration: { kind: "unlimited" }, hooks: JSON.parse(JSON.stringify(FORTUNE_HOOKS)) as Hook[] };
  }
  if (slug === TEST_MISFORTUNE) {
    return {
      id,
      slug,
      kind: "other",
      duration: { kind: "unlimited" },
      hooks: JSON.parse(JSON.stringify(MISFORTUNE_HOOKS)) as Hook[],
    };
  }
  if (slug === TEST_REACT_A) {
    return { id, slug, kind: "other", duration: { kind: "unlimited" }, hooks: JSON.parse(JSON.stringify(REACT_A_HOOKS)) as Hook[] };
  }
  if (slug === TEST_REACT_B) {
    return { id, slug, kind: "other", duration: { kind: "unlimited" }, hooks: JSON.parse(JSON.stringify(REACT_B_HOOKS)) as Hook[] };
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
] as const;

export function catalogEffectSlugs(): string[] {
  return [...Object.keys(CONDITIONS), ...TEST_EFFECT_SLUGS];
}

function fortSave(target: string): Step {
  return {
    id: "save",
    kind: "check",
    depth: 1,
    params: { who: target, stat: "fortitude", dc: "$casterSpellDC" },
    on: {
      failure: [
        { id: "naus1", kind: "addEffect", depth: 2, params: { target, effect: TEST_NAUSEATED, value: 1 } },
      ],
      critFailure: [
        { id: "naus2", kind: "addEffect", depth: 2, params: { target, effect: TEST_NAUSEATED, value: 2 } },
      ],
    },
  };
}

/** PLAN §7.4 test spell: 2 actions, spell attack, 2d6 poison, Fortitude, nauseated by degree. */
export function venomBoltSteps(target: string): Step[] {
  const save = fortSave(target);
  return [
    { id: "cost", kind: "spendActions", depth: 0, params: { n: 2 } },
    {
      id: "atk",
      kind: "check",
      depth: 0,
      params: { stat: "spell-attack", vs: { target, dc: "ac" } },
      on: {
        critSuccess: [
          { id: "dmg", kind: "rollDamage", depth: 1, params: { target, formula: "2d6", type: "poison", double: true } },
          save,
        ],
        success: [
          { id: "dmg", kind: "rollDamage", depth: 1, params: { target, formula: "2d6", type: "poison" } },
          save,
        ],
      },
    },
  ];
}

export function rulingSteps(): Step[] {
  const allowed: StepKind[] = ["rollDamage", "heal", "addEffect", "removeEffect"];
  return [
    {
      id: "ruling",
      kind: "needsDecision",
      depth: 0,
      params: {
        prompt: "GM ruling: pick an outcome for this test action.",
        rulesText: "M3 fixture. Answer with offered options or step atoms.",
        allowed,
        bounds: { maxDamageDice: 4, effectSlugs: catalogEffectSlugs(), maxHeal: 50 },
        decider: { kind: "gm" },
      },
    },
  ];
}

export function raiseShieldSteps(): Step[] {
  return [
    { id: "cost", kind: "spendActions", depth: 0, params: { n: 1 } },
    { id: "fx", kind: "addEffect", depth: 0, params: { effect: RAISE_A_SHIELD } },
  ];
}

export function damageSteps(args: {
  target: string;
  formula?: string;
  amount?: number;
  type: string;
  nonlethal?: boolean;
}): Step[] {
  if (args.formula !== undefined) {
    const params: Record<string, unknown> = { target: args.target, formula: args.formula, type: args.type };
    if (args.nonlethal) {
      params["nonlethal"] = true;
    }
    return [{ id: "roll", kind: "rollDamage", depth: 0, params }];
  }
  const params: Record<string, unknown> = { target: args.target, amount: args.amount ?? 0, type: args.type };
  if (args.nonlethal) {
    params["nonlethal"] = true;
  }
  return [{ id: "dmg", kind: "applyDamage", depth: 0, params }];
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

export function spellSteps(spell: string, target?: string): Step[] | { ok: false; detail: string } {
  const id = normalizeSpellId(spell);
  if (id === TEST_VENOM_BOLT) {
    if (!target) {
      return { ok: false, detail: "test-venom-bolt needs a target" };
    }
    return venomBoltSteps(target);
  }
  if (id === TEST_RULING) {
    return rulingSteps();
  }
  return { ok: false, detail: `unknown test spell ${spell}` };
}

/** Clone a step tree so each cast gets its own ids. */
export function cloneSteps(steps: Step[]): Step[] {
  return JSON.parse(JSON.stringify(steps)) as Step[];
}

export function cloneAtoms(atoms: StepAtom[]): StepAtom[] {
  return JSON.parse(JSON.stringify(atoms)) as StepAtom[];
}

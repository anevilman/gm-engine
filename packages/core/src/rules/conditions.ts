import type { ConditionSlug, EffectInstance, Hook } from "../types.ts";

export interface ConditionDef {
  slug: ConditionSlug;
  valued: boolean;
  hooks: Hook[];
}

/**
 * Built-in condition catalog. Data only: hooks are copied onto the instance.
 * Clumsy / enfeebled and the rest of the list arrive with M4 content.
 */
export const CONDITIONS: Record<ConditionSlug, ConditionDef> = {
  frightened: {
    slug: "frightened",
    valued: true,
    hooks: [
      { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-checks", value: "-$value" } },
      { kind: "modifier", mod: { slug: "frightened", type: "status", selector: "all-dcs", value: "-$value" } },
      {
        kind: "timing",
        at: "turnEnd",
        push: [{ kind: "adjustEffect", params: { slug: "frightened", by: -1 } }],
      },
    ],
  },
  "off-guard": {
    slug: "off-guard",
    valued: false,
    hooks: [{ kind: "modifier", mod: { slug: "off-guard", type: "circumstance", selector: "ac", value: -2 } }],
  },
  prone: {
    slug: "prone",
    valued: false,
    hooks: [
      { kind: "modifier", mod: { slug: "prone", type: "circumstance", selector: "attack-roll", value: -2 } },
      { kind: "modifier", mod: { slug: "prone", type: "circumstance", selector: "ac", value: -2 } },
    ],
  },
  unconscious: {
    slug: "unconscious",
    valued: false,
    hooks: [
      { kind: "modifier", mod: { slug: "unconscious", type: "status", selector: "ac", value: -4 } },
      { kind: "modifier", mod: { slug: "unconscious", type: "status", selector: "perception", value: -4 } },
      { kind: "modifier", mod: { slug: "unconscious", type: "status", selector: "reflex", value: -4 } },
      { kind: "modifier", mod: { slug: "off-guard", type: "circumstance", selector: "ac", value: -2 } },
    ],
  },
  dying: { slug: "dying", valued: true, hooks: [] },
  wounded: { slug: "wounded", valued: true, hooks: [] },
  doomed: { slug: "doomed", valued: true, hooks: [] },
  dead: { slug: "dead", valued: false, hooks: [] },
};

export function isConditionSlug(slug: string): slug is ConditionSlug {
  return Object.prototype.hasOwnProperty.call(CONDITIONS, slug);
}

function copyHooks(hooks: readonly Hook[]): Hook[] {
  return JSON.parse(JSON.stringify(hooks)) as Hook[];
}

/** Fill a built-in condition instance. Ids are assigned by the caller. */
export function instantiateCondition(id: string, slug: ConditionSlug, value?: number): EffectInstance {
  const def = CONDITIONS[slug];
  const effect: EffectInstance = {
    id,
    slug,
    kind: "condition",
    duration: { kind: "unlimited" },
    hooks: copyHooks(def.hooks),
  };
  if (value !== undefined) {
    effect.value = value;
  } else if (def.valued) {
    effect.value = 1;
  }
  return effect;
}

export function effectLabel(effect: { slug: string; value?: number }): string {
  return effect.value === undefined ? effect.slug : `${effect.slug} ${effect.value}`;
}

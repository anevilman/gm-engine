import type { Outcome, Step, StepAtom } from "../types.ts";

function hydrateAtom(atom: StepAtom, depth: number, id: string): Step {
  const step: Step = { id, kind: atom.kind, params: { ...(atom.params ?? {}) }, depth };
  if (atom.on) {
    const on: NonNullable<Step["on"]> = {};
    for (const [key, kids] of Object.entries(atom.on)) {
      if (!kids) {
        continue;
      }
      on[key as Outcome] = kids.map((child, index) => hydrateAtom(child, depth + 1, `${id}_${key}${index}`));
    }
    step.on = on;
  }
  return step;
}

export function hydrateAtoms(atoms: StepAtom[], depth: number, idPrefix: string): Step[] {
  return atoms.map((atom, index) => hydrateAtom(atom, depth, `${idPrefix}${index}`));
}

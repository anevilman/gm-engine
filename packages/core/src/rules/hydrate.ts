import type { Step, StepAtom } from "../types.ts";

export function hydrateAtom(atom: StepAtom): Step {
  const step: Step = { kind: atom.kind, params: { ...(atom.params ?? {}) } };
  if (atom.as) {
    step.as = atom.as;
  }
  return step;
}

export function hydrateAtoms(atoms: StepAtom[], _depth?: number, _idPrefix?: string): Step[] {
  return atoms.map((atom) => hydrateAtom(atom));
}

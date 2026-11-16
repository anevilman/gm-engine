import type { WorldState } from "../types.ts";
import type { FortuneMode } from "./before/rollTwice.beforeop.ts";
import { int } from "./rng.ts";

/** `1d20+7`, `1d20-3`, `1d20+0`. */
export function formatD20Formula(bonus: number): string {
  if (bonus < 0) {
    return `1d20${bonus}`;
  }
  return `1d20+${bonus}`;
}

/** One d20, or two when fortune or misfortune is active. Both together cancel to one roll. */
export function rollD20(
  rng: WorldState["rng"],
  mode: FortuneMode,
): { faces: number[]; kept: number; rng: WorldState["rng"] } {
  const first = int(rng, 20);
  if (mode === "once") {
    return { faces: [first.value], kept: first.value, rng: first.rng };
  }
  const second = int(first.rng, 20);
  const kept = mode === "higher" ? Math.max(first.value, second.value) : Math.min(first.value, second.value);
  return { faces: [first.value, second.value], kept, rng: second.rng };
}

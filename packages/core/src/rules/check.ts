import type { Degree } from "../types.ts";

const STEPS: readonly Degree[] = ["critFailure", "failure", "success", "critSuccess"];

function clampStep(index: number): Degree {
  if (index <= 0) {
    return "critFailure";
  }
  if (index >= 3) {
    return "critSuccess";
  }
  return STEPS[index] ?? "failure";
}

/**
 * PF2e degree of success. ≥ dc+10 crit success, ≥ dc success, ≤ dc−10 crit failure,
 * else failure. A natural 20 shifts one step up; a natural 1 shifts one step down.
 */
export function degreeOf(total: number, dc: number, d20Face: number): Degree {
  let index: number;
  if (total >= dc + 10) {
    index = 3;
  } else if (total >= dc) {
    index = 2;
  } else if (total <= dc - 10) {
    index = 0;
  } else {
    index = 1;
  }
  if (d20Face === 20) {
    index += 1;
  } else if (d20Face === 1) {
    index -= 1;
  }
  return clampStep(index);
}

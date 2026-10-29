import type { Hook } from "../../types.ts";
import { defineBeforeOp } from "../beforeop-def.ts";
import type { Collected } from "../scope.ts";

export type FortuneMode = "once" | "higher" | "lower";

/** Fortune and misfortune cancel. Several of one tag still roll twice. */
export function fortuneMode(hooks: readonly Collected<Extract<Hook, { kind: "before" }>>[]): FortuneMode {
  let fortune = false;
  let misfortune = false;
  for (const item of hooks) {
    if (item.hook.op.op !== "rollTwice") {
      continue;
    }
    if (item.hook.op.tag === "fortune") {
      fortune = true;
    }
    if (item.hook.op.tag === "misfortune") {
      misfortune = true;
    }
  }
  if (fortune && misfortune) {
    return "once";
  }
  if (fortune) {
    return "higher";
  }
  if (misfortune) {
    return "lower";
  }
  return "once";
}

export default defineBeforeOp({ kind: "rollTwice" });

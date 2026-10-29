import type { Hook } from "../../types.ts";
import { defineBeforeOp } from "../beforeop-def.ts";
import { typeMatches } from "../damage-type.ts";
import type { Collected } from "../scope.ts";

/** Subtract each reduceDamage hook, in collected order, after IWR. */
export function applyReduceDamage(
  amount: number,
  damageType: string,
  hooks: readonly Collected<Extract<Hook, { kind: "before" }>>[],
): number {
  let next = amount;
  for (const item of hooks) {
    if (item.hook.op.op !== "reduceDamage") {
      continue;
    }
    const opType = item.hook.op.type;
    if (opType !== undefined && !typeMatches(opType, damageType)) {
      continue;
    }
    const by = item.hook.op.by === "$value" ? (item.effect.value ?? 0) : item.hook.op.by;
    next = Math.max(0, next - by);
  }
  return next;
}

export default defineBeforeOp({ kind: "reduceDamage" });

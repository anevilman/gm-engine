import type { Session } from "../../draft.ts";
import { tracing } from "../../trace.ts";
import type { Step } from "../../types.ts";
import { creatureOf } from "../actors.ts";
import { applyIwr, fieldsIwr, iwrFromHook, mergeIwr } from "../before/iwr.beforeop.ts";
import { applyReduceDamage } from "../before/reduceDamage.beforeop.ts";
import { fortuneMode, type FortuneMode } from "../before/rollTwice.beforeop.ts";
import { defineHook } from "../hook-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";

/**
 * Before-hooks for one step. Order is fixed: fortune/misfortune, then the
 * target's field IWR, then iwr hooks in collected order, then reduceDamage
 * in collected order. Shield-hp damage and a reaction that already set
 * `afterIwr` skip the IWR pass.
 */
export function applyBefore(
  session: Session,
  actor: string,
  step: Step,
  skipIwr: boolean,
): { fortune: FortuneMode } {
  const collected = collectEffects(session.working, involvedIds(step, actor));
  const befores = matchingHooks(collected, "before", step, actor, session.working);
  const fortune = fortuneMode(befores);
  const twice = befores.some((item) => item.hook.op.op === "rollTwice");
  if (twice && session.trace !== undefined && tracing(session.trace)) {
    session.trace.record({
      kind: "before",
      op: "rollTwice",
      outcome: fortune === "once" ? "cancelled" : fortune,
    });
  }
  if (step.kind !== "applyDamage" || typeof step.params["path"] === "string" || skipIwr) {
    return { fortune };
  }
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const entity = target ? creatureOf(session.working, target) : undefined;
  const type = typeof step.params["type"] === "string" ? step.params["type"] : "untyped";
  const raw = typeof step.params["raw"] === "number" ? step.params["raw"] : typeof step.params["amount"] === "number" ? step.params["amount"] : 0;
  step.params["raw"] = raw;
  const parts = entity ? [fieldsIwr(entity)] : [];
  for (const item of befores) {
    if (item.hook.op.op === "iwr") {
      parts.push(iwrFromHook(item.hook.op));
    }
  }
  const iwr = applyIwr(raw, type, mergeIwr(parts));
  const amount = applyReduceDamage(iwr.amount, type, befores);
  step.params["afterIwr"] = iwr.immune ? 0 : amount;
  step.params["amount"] = amount;
  if (session.trace !== undefined && tracing(session.trace)) {
    session.trace.record({
      kind: "before",
      op: "iwr",
      outcome: iwr.immune ? "immune" : "applied",
      amount: iwr.amount,
    });
    session.trace.record({
      kind: "before",
      op: "reduceDamage",
      outcome: amount < iwr.amount ? "reduced" : "unchanged",
      amount,
    });
  }
  return { fortune };
}

export default defineHook({ kind: "before" });

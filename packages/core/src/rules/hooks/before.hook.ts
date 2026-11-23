import type { Session } from "../../draft.ts";
import { tracing } from "../../trace.ts";
import type { Step } from "../../types.ts";
import { applyReduceDamage } from "../before/reduceDamage.beforeop.ts";
import { replacedStep } from "../before/replaceStep.beforeop.ts";
import { fortuneMode, type FortuneMode } from "../before/rollTwice.beforeop.ts";
import { defineHook } from "../hook-def.ts";
import { collectEffects, involvedIds, matchingHooks } from "../hooks.ts";
import { stepPlaceholderCtx } from "../step-ctx.ts";

/** Plumbing cap so two `replaceStep` hooks cannot cycle. */
const MAX_REPLACEMENTS = 8;

/**
 * Before-hooks for one step. The first matching `replaceStep` substitutes the
 * step, and before-hooks run again on the substitute so a replacement can
 * match its own hooks. Fortune and misfortune apply to the step that remains.
 * On creature `applyDamage` (not shield `path`), `reduceDamage` then lowers
 * the amount that immunity, weakness, and resistance already produced. A
 * resumed step recomputes from `preReduce` so the subtraction happens once.
 */
export function applyBefore(session: Session, actor: string, step: Step): { fortune: FortuneMode; step: Step } {
  let current = step;
  for (let n = 0; n < MAX_REPLACEMENTS; n += 1) {
    const collected = collectEffects(session.working, involvedIds(current, actor));
    const befores = matchingHooks(collected, "before", current, actor, session.working);
    const replacement = befores.find((item) => item.hook.op.op === "replaceStep");
    if (!replacement || replacement.hook.op.op !== "replaceStep") {
      const fortune = fortuneMode(befores);
      const twice = befores.some((item) => item.hook.op.op === "rollTwice");
      if (twice && session.trace !== undefined && tracing(session.trace)) {
        session.trace.record({
          kind: "before",
          op: "rollTwice",
          outcome: fortune === "once" ? "cancelled" : fortune,
        });
      }
      if (current.kind !== "applyDamage" || typeof current.params["path"] === "string") {
        return { fortune, step: current };
      }
      const type = typeof current.params["type"] === "string" ? current.params["type"] : "untyped";
      const incoming = typeof current.params["amount"] === "number" ? current.params["amount"] : 0;
      const base = typeof current.params["preReduce"] === "number" ? current.params["preReduce"] : incoming;
      current.params["preReduce"] = base;
      if (typeof current.params["raw"] !== "number") {
        current.params["raw"] = base;
      }
      const amount = applyReduceDamage(base, type, befores);
      current.params["amount"] = amount;
      current.params["afterIwr"] = amount;
      if (session.trace !== undefined && tracing(session.trace)) {
        session.trace.record({
          kind: "before",
          op: "reduceDamage",
          outcome: amount < base ? "reduced" : "unchanged",
          amount,
        });
      }
      return { fortune, step: current };
    }
    const self = replacement.bearer.kind === "map" ? replacement.appliesTo : replacement.entityId;
    current = replacedStep(
      current,
      replacement.hook.op.step,
      stepPlaceholderCtx(session.working, actor, current, { self, effect: replacement.effect }),
    );
    if (session.trace !== undefined && tracing(session.trace)) {
      session.trace.record({ kind: "before", op: "replaceStep", outcome: current.kind });
    }
  }
  return { fortune: "once", step: current };
}

export default defineHook({ kind: "before" });

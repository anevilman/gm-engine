import type { Step, StepAtom } from "../../types.ts";
import { defineBeforeOp } from "../beforeop-def.ts";
import { resolveParams } from "../placeholders.ts";
import type { PlaceholderCtx } from "../placeholder-def.ts";

/** Drop keys whose placeholder resolved to nothing. Arrays stay intact. */
function definedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => definedDeep(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (child === undefined) {
        continue;
      }
      out[key] = definedDeep(child);
    }
    return out;
  }
  return value;
}

/**
 * The step a `replaceStep` before-op substitutes. Placeholders resolve against
 * the step being replaced. The op does not inspect the step kind.
 */
export function replacedStep(step: Step, template: StepAtom, ctx: PlaceholderCtx): Step {
  const params = definedDeep(resolveParams(template.params, { ...ctx, params: step.params }));
  const next: Step = {
    kind: template.kind,
    params: params !== null && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {},
  };
  if (template.as !== undefined) {
    next.as = template.as;
  }
  return next;
}

export default defineBeforeOp({ kind: "replaceStep" });

import { DefaultStepOutput, defineStep } from "../../../rules/step-def.ts";
import type { StepKind } from "../../../types.ts";

/** Same kind as the nested fixture, different folder. Not part of the real registry. */
export default defineStep({
  kind: "fixture-kind" as StepKind,
  output: DefaultStepOutput,
  run: () => ({ ok: false, reason: "schema", detail: "duplicate fixture" }),
});

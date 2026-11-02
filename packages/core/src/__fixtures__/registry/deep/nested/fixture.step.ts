import { DefaultStepOutput, defineStep } from "../../../../rules/step-def.ts";
import type { StepKind } from "../../../../types.ts";

/** Discovered only when a test points the generator at this directory. */
export default defineStep({
  kind: "fixture-kind" as StepKind,
  output: DefaultStepOutput,
  run: () => ({ ok: false, reason: "schema", detail: "fixture" }),
});

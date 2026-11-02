import { defineStep } from "../step-def.ts";
import { CheckOutput, checkPreconditions, runCheckRoll } from "./check-roll.ts";

export default defineStep({
  kind: "attackRoll",
  output: CheckOutput,
  preconditions: checkPreconditions,
  run: (ctx) => runCheckRoll(ctx, "attackRolled"),
});

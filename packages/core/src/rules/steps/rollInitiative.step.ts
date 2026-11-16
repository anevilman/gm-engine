import { z } from "zod";
import { defineStep } from "../step-def.ts";
import { checkPreconditions, runCheckRoll } from "./check-roll.ts";

export const InitiativeOutput = z
  .object({
    total: z.number(),
    die: z.number(),
    stat: z.string(),
    dice: z.array(z.number()),
    modifiers: z.array(z.unknown()),
  })
  .passthrough();

export default defineStep({
  kind: "rollInitiative",
  output: InitiativeOutput,
  preconditions: checkPreconditions,
  run: (ctx) => runCheckRoll(ctx, "initiativeRolled"),
});

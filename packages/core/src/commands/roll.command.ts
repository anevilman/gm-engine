import { parseFormula, rollTerms } from "../rules/dice.ts";
import { reject, runPatches, WORLD_MAP_ID } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "roll",
  run: (ctx) =>
    runPatches(ctx, (writer) => {
      const command = ctx.command;
      const parsed = parseFormula(command.formula);
      if (!parsed.ok) {
        return reject("schema", parsed.detail);
      }
      const rolled = rollTerms(writer.working.rng, parsed, command.label !== undefined ? { label: command.label } : {});
      if (parsed.terms.some((term) => term.kind === "dice")) {
        writer.set(["rng"], rolled.rng);
      }
      writer.setDice([rolled.record]);
      return { perceiverMapIds: [WORLD_MAP_ID], type: "roll", payload: { kind: "rolled", roll: rolled.record } };
    }),
});

import { parseFormula, rollTerms } from "../rules/dice.ts";
import { reject, runPatches, WORLD_MAP_ID } from "../runtime.ts";
import type { Command } from "../types.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "roll",
  slash: {
    usage: "/roll <formula> [label]",
    parse: (tokens) => {
      if (tokens.length === 0) {
        return { ok: false, detail: "missing formula" };
      }
      const first = tokens[0]!;
      const parsed = parseFormula(first);
      if (!parsed.ok) {
        const joined = tokens.join(" ");
        const all = parseFormula(joined);
        if (!all.ok) {
          return { ok: false, detail: parsed.detail };
        }
        return { ok: true, command: { kind: "roll", formula: joined } };
      }
      const label = tokens.slice(1).join(" ").trim();
      const command: Command = { kind: "roll", formula: first };
      if (label.length > 0) {
        command.label = label;
      }
      return { ok: true, command };
    },
  },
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

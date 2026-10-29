import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "rewind",
  run: (ctx) => ({
    ok: true,
    events: [],
    state: ctx.state,
    warnings: [],
    directive: { type: "rewind", toSeq: ctx.command.toSeq },
  }),
});

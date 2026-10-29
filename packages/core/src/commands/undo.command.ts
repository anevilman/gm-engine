import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "undo",
  run: (ctx) => ({ ok: true, events: [], state: ctx.state, warnings: [], directive: { type: "undo" } }),
});

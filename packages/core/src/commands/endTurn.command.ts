import { defineCommand } from "./command-def.ts";
import { runTurn } from "./turn-boundary.ts";

export default defineCommand({
  kind: "endTurn",
  run: (ctx) => runTurn(ctx),
});

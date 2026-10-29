import { defineCommand } from "./command-def.ts";
import { runTurn } from "./turn-boundary.ts";

export default defineCommand({
  kind: "startTurn",
  run: (ctx) => runTurn(ctx),
});

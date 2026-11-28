import { runPatches } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "narrate",
  run: (ctx) =>
    runPatches(ctx, () => ({ perceiverMapIds: [ctx.state.worldMapId], type: "narrate", payload: ctx.command })),
});

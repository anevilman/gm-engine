import { runPatches, WORLD_MAP_ID } from "../runtime.ts";
import { defineCommand } from "./command-def.ts";

export default defineCommand({
  kind: "narrate",
  run: (ctx) =>
    runPatches(ctx, () => ({ perceiverMapIds: [WORLD_MAP_ID], type: "narrate", payload: ctx.command })),
});

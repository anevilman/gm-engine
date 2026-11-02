import { defineCommand } from "./command-def.ts";
import { launchActivity } from "./activity-command.ts";

export default defineCommand({
  kind: "raiseShield",
  run: (ctx) =>
    launchActivity(ctx, {
      kind: "raise-a-shield",
      actor: ctx.command.actor,
      targets: [],
      wrapType: "startActivity",
      wrapPayload: { kind: "startActivity", activity: "raise-a-shield", actor: ctx.command.actor, targets: [] },
    }),
});

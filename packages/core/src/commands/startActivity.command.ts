import { defineCommand } from "./command-def.ts";
import { launchActivity } from "./activity-command.ts";

export default defineCommand({
  kind: "startActivity",
  run: (ctx) => {
    const command = ctx.command;
    return launchActivity(ctx, {
      kind: command.activity,
      actor: command.actor,
      targets: command.targets,
      params: command.params,
      wrapType: "startActivity",
      wrapPayload: command,
    });
  },
});

import { normalizeSpellId } from "../rules/test-content.ts";
import type { ActivityKind } from "../types.ts";
import { defineCommand } from "./command-def.ts";
import { launchActivity } from "./activity-command.ts";
import { reject } from "../runtime.ts";

export default defineCommand({
  kind: "castSpell",
  run: (ctx) => {
    const command = ctx.command;
    const spell = normalizeSpellId(command.spell);
    if (!spell) {
      return reject("schema", `unknown test spell ${command.spell}`);
    }
    const targets = command.target ? [command.target] : [];
    if (spell === "test-venom-bolt" && targets.length === 0) {
      return reject("schema", "test-venom-bolt needs a target");
    }
    return launchActivity(ctx, {
      kind: spell as ActivityKind,
      actor: command.actor,
      targets,
      wrapType: "startActivity",
      wrapPayload: { kind: "startActivity", activity: spell, actor: command.actor, targets },
    });
  },
});

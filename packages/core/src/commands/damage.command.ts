import { defineCommand } from "./command-def.ts";
import { launchActivity } from "./activity-command.ts";
import { reject } from "../runtime.ts";

export default defineCommand({
  kind: "damage",
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.state.entities[command.target]) {
      return reject("unknownRef", `unknown entity ${command.target}`);
    }
    const hasFormula = command.formula !== undefined;
    const hasAmount = command.amount !== undefined;
    if (hasFormula === hasAmount) {
      return reject("schema", "damage needs exactly one of formula or amount");
    }
    return launchActivity(ctx, {
      kind: "test-damage",
      actor: command.target,
      targets: [command.target],
      params: {
        ...(command.formula !== undefined ? { formula: command.formula } : {}),
        ...(command.amount !== undefined ? { amount: command.amount } : {}),
        damageType: command.type,
        ...(command.nonlethal === true ? { nonlethal: true } : {}),
      },
      skipCanAct: true,
      wrapType: "startActivity",
      wrapPayload: { kind: "startActivity", activity: "test-damage", actor: command.target, targets: [command.target] },
    });
  },
});

import { parseFormula } from "../rules/dice.ts";
import { heal, rollDamage } from "../rules/step-builders.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { reject, finishQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { resolveMapId } from "../location.ts";
import { runQueue } from "../rules/runner.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

export default defineCommand({
  kind: "heal",
  slash: {
    usage: "/heal <target> <formula|N>",
    parse: (tokens, state) => {
      const targetTok = tokens[0];
      const qty = tokens[1];
      if (!targetTok || !qty) {
        return { ok: false, detail: "missing target or amount" };
      }
      const who = resolveEntity(state, targetTok);
      if (!who.ok) {
        return who;
      }
      const asNumber = Number(qty);
      if (/^\d+(\.\d+)?$/.test(qty) && Number.isFinite(asNumber)) {
        return { ok: true, command: { kind: "heal", target: who.entity.id, amount: asNumber } };
      }
      const parsed = parseFormula(qty);
      if (!parsed.ok) {
        return { ok: false, detail: parsed.detail };
      }
      return { ok: true, command: { kind: "heal", target: who.entity.id, formula: qty } };
    },
  },
  steps(a, step) {
    const target = a.target ?? a.actor;
    const formula = typeof a.formula === "string" ? a.formula : undefined;
    const amount = typeof a.amount === "number" ? a.amount : undefined;
    switch (step) {
      case 0:
        if (formula !== undefined) {
          return { do: [rollDamage(target, formula, { type: "healing" })], next: 1 };
        }
        return { do: [{ kind: "rollDamage", params: { target, amount: amount ?? 0, type: "healing" } }], next: 1 };
      case 1: {
        const total = a.rollDamage?.total ?? amount ?? 0;
        return { do: [heal(target, total)], done: true };
      }
      default:
        return { done: true };
    }
  },
  run: (ctx) => {
    const command = ctx.command;
    if (!ctx.state.entities[command.target]) {
      return reject("unknownRef", `unknown entity ${command.target}`);
    }
    const hasFormula = command.formula !== undefined;
    const hasAmount = command.amount !== undefined;
    if (hasFormula === hasAmount) {
      return reject("schema", "heal needs exactly one of formula or amount");
    }
    const session = runQueueSession(ctx);
    const rootSeq = ctx.state.version + 1;
    const begun = beginCommandActivity(
      session,
      stampRoot(
        {
          actor: command.target,
          rootSeq,
          wrapRoot: {
            type: "heal",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.target)]),
            actorEntityId: command.target,
          },
        },
        ctx.env,
        ctx.authority,
      ),
      {
        command: "heal",
        actor: command.target,
        targets: [command.target],
        params: {
          ...(command.formula !== undefined ? { formula: command.formula } : {}),
          ...(command.amount !== undefined ? { amount: command.amount } : {}),
        },
      },
    );
    if (!begun.ok) {
      return reject(begun.reason, begun.detail);
    }
    const halt = runQueue(
      session,
      stampRoot({ actor: command.target, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority),
    );
    return finishQueue(ctx.state, session, halt, ctx.visibility);
  },
});

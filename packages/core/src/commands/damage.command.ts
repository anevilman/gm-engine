import { parseFormula } from "../rules/dice.ts";
import { applyDamage, rollDamage } from "../rules/step-builders.ts";
import { beginCommandActivity } from "./activity-command.ts";
import { reject, finishQueue, runQueueSession, stampRoot, unique } from "../runtime.ts";
import { resolveMapId } from "../location.ts";
import { runQueue } from "../rules/runner.ts";
import { defineCommand } from "./command-def.ts";
import { resolveEntity } from "./slash-default.ts";

export default defineCommand({
  kind: "damage",
  slash: {
    usage: "/damage <target> <formula|N> [type] [nonlethal]",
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
      const restToks = tokens.slice(2);
      const nonlethal = restToks.some((tok) => tok.toLowerCase() === "nonlethal");
      const typeTok = restToks.find((tok) => tok.toLowerCase() !== "nonlethal");
      const type = typeTok ?? "untyped";
      const asNumber = Number(qty);
      if (/^\d+(\.\d+)?$/.test(qty) && Number.isFinite(asNumber)) {
        return {
          ok: true,
          command: {
            kind: "damage",
            target: who.entity.id,
            type,
            amount: asNumber,
            ...(nonlethal ? { nonlethal: true } : {}),
          },
        };
      }
      const parsed = parseFormula(qty);
      if (!parsed.ok) {
        return { ok: false, detail: parsed.detail };
      }
      return {
        ok: true,
        command: {
          kind: "damage",
          target: who.entity.id,
          type,
          formula: qty,
          ...(nonlethal ? { nonlethal: true } : {}),
        },
      };
    },
  },
  steps(a, step) {
    const target = a.target ?? a.actor;
    const type = typeof a.damageType === "string" ? a.damageType : "untyped";
    const formula = typeof a.formula === "string" ? a.formula : undefined;
    const amount = typeof a.amount === "number" ? a.amount : undefined;
    const nonlethal = a.nonlethal === true;
    switch (step) {
      case 0:
        if (formula !== undefined) {
          return { do: [rollDamage(target, formula, { type, nonlethal })], next: 1 };
        }
        return {
          do: [{ kind: "rollDamage", params: { target, amount: amount ?? 0, type, ...(nonlethal ? { nonlethal: true } : {}) } }],
          next: 1,
        };
      case 1: {
        const total = a.rollDamage?.total ?? amount ?? 0;
        const crit = (a as { crit?: unknown }).crit === true;
        return { do: [applyDamage(target, total, { type, nonlethal, crit })], done: true };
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
      return reject("schema", "damage needs exactly one of formula or amount");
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
            type: "damage",
            payload: command,
            perceiverMapIds: unique([resolveMapId(ctx.state, command.target)]),
            actorEntityId: command.target,
          },
        },
        ctx.env,
        ctx.authority,
      ),
      {
        command: "damage",
        actor: command.target,
        targets: [command.target],
        params: {
          ...(command.formula !== undefined ? { formula: command.formula } : {}),
          ...(command.amount !== undefined ? { amount: command.amount } : {}),
          damageType: command.type,
          type: command.type,
          ...(command.nonlethal === true ? { nonlethal: true } : {}),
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

import type { Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { afterDamage } from "../consequences.ts";
import { applyDamage as writeDamage, type DamageResult } from "../damage.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "applyDamage",
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = typeof ctx.step.params["target"] === "string" ? ctx.step.params["target"] : ctx.actor;
    const amount = Number(ctx.step.params["amount"] ?? 0);
    const type = typeof ctx.step.params["type"] === "string" ? ctx.step.params["type"] : undefined;
    const path = typeof ctx.step.params["path"] === "string" ? ctx.step.params["path"] : undefined;
    const nonlethal = ctx.step.params["nonlethal"] === true;
    const crit = ctx.step.params["crit"] === true;
    const raw = typeof ctx.step.params["raw"] === "number" ? ctx.step.params["raw"] : amount;
    const afterIwr = typeof ctx.step.params["afterIwr"] === "number" ? ctx.step.params["afterIwr"] : amount;
    if (path === "fields.shield.hp") {
      const entity = creatureOf(ctx.writer.working, target);
      if (!entity?.fields.shield) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", step: ctx.step, why: "no shield" },
          perceiverIds: [target],
          actorEntityId: target,
        };
      }
      const hp = entity.fields.shield.hp;
      const current = Math.max(0, hp.current - Math.max(0, amount));
      const next = { hardness: entity.fields.shield.hardness, hp: { current, max: hp.max } };
      ctx.writer.engineSet(target, "fields.shield", next, "shield pinned, damage not applied");
      const notes: string[] = [];
      if (current === 0 && hp.current > 0) {
        notes.push("shield destroyed");
      }
      return {
        ok: true,
        type: "damageDealt",
        payload: { kind: "damageDealt", target, raw, afterIwr: amount, type, path, notes, crit: false },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const applied = writeDamage(ctx.writer, target, { amount, type, nonlethal, crit });
    if ("ok" in applied) {
      return rejectHalt("unknownRef", applied.detail);
    }
    const payload: Record<string, unknown> = {
      kind: "damageDealt",
      target,
      raw,
      afterIwr,
      crit,
      amount: applied.amount,
    };
    if (type !== undefined) {
      payload["type"] = type;
    }
    if (nonlethal) {
      payload["nonlethal"] = true;
    }
    return {
      ok: true,
      type: "damageDealt",
      payload,
      perceiverIds: [target],
      actorEntityId: target,
      afterCommit: () => {
        afterDamage(ctx.session, applied as DamageResult);
      },
    };
  },
});

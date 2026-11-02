import { z } from "zod";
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

export const ApplyDamageOutput = z
  .object({
    applied: z.number(),
    skipped: z.boolean(),
  })
  .passthrough();

function hpAt(value: unknown): { current: number; max: number } | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record["current"] !== "number" || typeof record["max"] !== "number") {
    return null;
  }
  return { current: record["current"], max: record["max"] };
}

export default defineStep({
  kind: "applyDamage",
  output: ApplyDamageOutput,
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
    if (path !== undefined) {
      const entity = creatureOf(ctx.writer.working, target);
      if (!entity) {
        return rejectHalt("unknownRef", `unknown entity ${target}`);
      }
      const parts = path.split(".");
      let cursor: unknown = entity;
      for (const part of parts) {
        if (cursor === null || typeof cursor !== "object") {
          cursor = undefined;
          break;
        }
        cursor = (cursor as Record<string, unknown>)[part];
      }
      const hp = hpAt(cursor);
      if (!hp) {
        const output = { applied: 0, skipped: true };
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", step: ctx.step, why: `no hp at ${path}`, output },
          output,
          perceiverIds: [target],
          actorEntityId: target,
        };
      }
      const current = Math.max(0, hp.current - Math.max(0, amount));
      const notes: string[] = [];
      if (current === 0 && hp.current > 0) {
        notes.push(path.includes("shield") ? "shield destroyed" : `${path} reduced to 0`);
      }
      ctx.writer.engineSet(target, path, { current, max: hp.max }, `${path} pinned, damage not applied`);
      const output = { applied: hp.current - current, skipped: false };
      return {
        ok: true,
        type: "damageDealt",
        payload: { kind: "damageDealt", target, raw, afterIwr: amount, type, path, notes, crit: false, output },
        output,
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const applied = writeDamage(ctx.writer, target, { amount, type, nonlethal, crit });
    if ("ok" in applied) {
      return rejectHalt("unknownRef", applied.detail);
    }
    const skipped = ctx.writer.skipped.some((item) => item.path.includes("hp"));
    const output = { applied: applied.amount, skipped };
    const payload: Record<string, unknown> = {
      kind: "damageDealt",
      target,
      raw,
      afterIwr,
      crit,
      amount: applied.amount,
      output,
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
      output,
      perceiverIds: [target],
      actorEntityId: target,
      afterCommit: () => {
        afterDamage(ctx.session, applied as DamageResult);
      },
    };
  },
});

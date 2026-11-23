import { z } from "zod";
import type { ActivityEntity, Step, WorldState } from "../../types.ts";
import { activityOf } from "../activity-def.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { defineStep, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  return target ?? (typeof step.params["who"] === "string" ? step.params["who"] : actor);
}

/**
 * Walk the parent chain for an activity whose fields flag this damage as blocked.
 * The flag and the hardness pool are ordinary activity fields. This step does
 * not know which feat set them.
 */
function blockHost(state: WorldState, activityId: string): ActivityEntity | undefined {
  const seen = new Set<string>();
  let current: string | undefined = activityId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const activity = activityOf(state, current);
    if (!activity) {
      return undefined;
    }
    if (activity.fields["shieldBlock"] === true) {
      return activity;
    }
    const parent = activity.fields.parent;
    current = typeof parent === "string" ? parent : undefined;
  }
  return undefined;
}

export const ApplyShieldBlockOutput = z
  .object({
    amount: z.number(),
    absorbed: z.number(),
    damage: z.number(),
    hardness: z.number(),
    skipped: z.boolean(),
  })
  .passthrough();

/**
 * One hardness pool for every damage instance of the attack that set the flag.
 * The first instance stores the remaining pool on that activity. Later
 * instances read it, including 0. The creature and the shield each take the
 * damage that hardness did not absorb. Shield HP is a field write, not
 * creature immunity, weakness, or resistance.
 */
export default defineStep({
  kind: "applyShieldBlock",
  output: ApplyShieldBlockOutput,
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const amount = Math.max(0, Number(ctx.step.params["amount"] ?? 0));
    const skip = (why: string) => {
      const output = { amount, absorbed: 0, damage: 0, hardness: 0, skipped: true };
      return {
        ok: true as const,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", step: ctx.step.kind, why, output },
        output,
        perceiverIds: [target],
        actorEntityId: target,
      };
    };
    const host = blockHost(ctx.writer.working, ctx.activityId);
    if (!host) {
      return skip("no block");
    }
    const entity = creatureOf(ctx.writer.working, target);
    const shield = entity?.fields.shield;
    if (!entity || !shield) {
      return skip("no shield");
    }
    const stored = host.fields["shieldBlockPool"];
    const pool = typeof stored === "number" ? stored : shield.hardness;
    const absorbed = Math.min(pool, amount);
    const remainder = amount - absorbed;
    const nextPool = pool - absorbed;
    const current = Math.max(0, shield.hp.current - remainder);
    ctx.step.params["blocked"] = true;
    ctx.writer.engineSet(host.id, "fields", { ...host.fields, shieldBlockPool: nextPool }, "fields pinned, shield pool not written");
    const wrote = ctx.writer.engineSet(
      target,
      "fields.shield",
      { ...shield, hp: { current, max: shield.hp.max } },
      "fields.shield pinned, shield damage not applied",
    );
    const name = typeof shield.name === "string" && shield.name.length > 0 ? shield.name : "shield";
    const output = {
      amount: remainder,
      absorbed,
      damage: wrote ? remainder : 0,
      hardness: shield.hardness,
      skipped: !wrote,
    };
    return {
      ok: true,
      type: "shieldBlocked",
      payload: {
        kind: "shieldBlocked",
        target,
        shield: name,
        hardness: shield.hardness,
        absorbed,
        damage: output.damage,
        output,
      },
      output,
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

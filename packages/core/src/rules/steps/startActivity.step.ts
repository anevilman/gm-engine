import { z } from "zod";
import { isCreature } from "../../location.ts";
import { hasTag } from "../hooks.ts";
import type { ActivityKind } from "../../types.ts";
import { getActivityRegistry } from "../../registry.ts";
import type { ActivityDef } from "../activity-def.ts";
import { activityOf } from "../activity-def.ts";
import { spawnChildActivity } from "../activity-spawn.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

export const StartActivityOutput = z
  .object({
    activityId: z.string(),
    kind: z.string(),
  })
  .passthrough();

export default defineStep({
  kind: "startActivity",
  output: StartActivityOutput,
  preconditions: (state, _actor, step) => {
    const kind = step.params["kind"];
    if (typeof kind !== "string" || !getActivityRegistry<ActivityDef>().has(kind) || kind === "command") {
      return { ok: false, why: `unknown activity ${String(kind)}` };
    }
    const actor = typeof step.params["actor"] === "string" ? step.params["actor"] : undefined;
    if (actor && actor !== "$next" && !state.entities[actor]) {
      return { ok: false, why: `unknown actor ${actor}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const kind = ctx.step.params["kind"] as ActivityKind;
    let actor = typeof ctx.step.params["actor"] === "string" ? ctx.step.params["actor"] : ctx.actor;
    if (actor === "$next") {
      const encounter = ctx.writer.working.encounter;
      if (!encounter || encounter.order.length === 0) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", why: "no encounter" },
          output: { ok: true as const },
          perceiverIds: [ctx.actor],
          actorEntityId: ctx.actor,
        };
      }
      const current = activityOf(ctx.writer.working, ctx.activityId)?.fields.actor ?? ctx.actor;
      const idx = encounter.order.indexOf(current);
      let nextIndex = idx >= 0 ? idx : encounter.turnIndex;
      let round = encounter.round;
      const n = encounter.order.length;
      let picked: string | undefined;
      for (let step = 0; step < n; step += 1) {
        nextIndex = (nextIndex + 1) % n;
        if (nextIndex === 0) {
          round += 1;
        }
        const candidate = encounter.order[nextIndex];
        const entity = candidate ? ctx.writer.working.entities[candidate] : undefined;
        if (candidate && entity && isCreature(entity) && !hasTag(ctx.writer.working, entity.id, "out-of-turn-order")) {
          picked = candidate;
          break;
        }
      }
      if (!picked) {
        return {
          ok: true,
          type: "stepSkipped",
          payload: { kind: "stepSkipped", why: "no next participant" },
          output: { ok: true as const },
          perceiverIds: [ctx.actor],
          actorEntityId: ctx.actor,
        };
      }
      ctx.writer.set(["encounter", "turnIndex"], nextIndex);
      ctx.writer.set(["encounter", "round"], round);
      actor = picked;
    }
    const rawTargets = ctx.step.params["targets"];
    const targets = Array.isArray(rawTargets) ? rawTargets.map(String) : [];
    const rawParent = typeof ctx.step.params["parent"] === "string" ? ctx.step.params["parent"] : "";
    const parent =
      rawParent && rawParent !== "$activity" && rawParent !== "$parent" && activityOf(ctx.writer.working, rawParent)
        ? rawParent
        : rawParent === "$parent"
          ? (activityOf(ctx.writer.working, ctx.activityId)?.fields.parent ?? ctx.activityId)
          : ctx.activityId;
    const params =
      ctx.step.params["params"] && typeof ctx.step.params["params"] === "object"
        ? (ctx.step.params["params"] as Record<string, unknown>)
        : undefined;
    const spawned = spawnChildActivity(ctx, {
      kind,
      actor,
      targets,
      parent,
      params,
      depth: ctx.depth + 1,
    });
    if (!spawned.ok) {
      return rejectHalt(spawned.reason, spawned.detail);
    }
    const output = { activityId: spawned.activityId, kind };
    return {
      ok: true,
      type: "activityStarted",
      payload: { type: "activityStarted", activityId: spawned.activityId, activity: kind, parent },
      output,
      perceiverIds: [actor],
      actorEntityId: actor,
    };
  },
});

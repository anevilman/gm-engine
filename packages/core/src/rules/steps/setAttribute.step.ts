import { z } from "zod";
import type { Step, WorldState } from "../../types.ts";
import { requireCreature } from "../actors.ts";
import { writeAttribute } from "../effects.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "setAttribute",
  output: z.object({ ok: z.literal(true), slug: z.string(), value: z.union([z.number(), z.boolean()]).optional() }).passthrough(),
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const slug = String(ctx.step.params["slug"] ?? "");
    if (!slug) {
      return rejectHalt("schema", "setAttribute needs a slug");
    }
    const raw = ctx.step.params["value"];
    const value = typeof raw === "boolean" || typeof raw === "number" ? raw : true;
    const wrote = writeAttribute(ctx.writer, target, slug, value, `attributes pinned, ${slug} not set`);
    const output = { ok: true as const, slug, value, skipped: !wrote };
    return {
      ok: true,
      type: wrote ? "attributeSet" : "stepSkipped",
      payload: { kind: wrote ? "attributeSet" : "stepSkipped", target, slug, value, output },
      output,
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

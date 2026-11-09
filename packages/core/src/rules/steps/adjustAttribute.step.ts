import { z } from "zod";
import type { Step, WorldState } from "../../types.ts";
import { attributeNumber } from "../../location.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { writeAttribute } from "../effects.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function idOf(step: Step, actor: string): string {
  const target = typeof step.params["target"] === "string" ? step.params["target"] : undefined;
  const who = typeof step.params["who"] === "string" ? step.params["who"] : actor;
  return target ?? who;
}

export default defineStep({
  kind: "adjustAttribute",
  output: z.object({ ok: z.literal(true), slug: z.string(), from: z.number(), to: z.number() }).passthrough(),
  preconditions: (state: WorldState, actor: string, step: Step) => requireCreature(state, idOf(step, actor)),
  run: (ctx: StepRunCtx) => {
    const target = idOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, target);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown entity ${target}`);
    }
    const slug = String(ctx.step.params["slug"] ?? "");
    if (!slug) {
      return rejectHalt("schema", "adjustAttribute needs a slug");
    }
    const by = Number(ctx.step.params["by"] ?? 0);
    const from = attributeNumber(entity, slug);
    if (from === 0 && by < 0) {
      return {
        ok: true,
        type: "stepSkipped",
        payload: { kind: "stepSkipped", why: `${slug} missing`, target },
        output: { ok: true as const, slug, from: 0, to: 0 },
        perceiverIds: [target],
        actorEntityId: target,
      };
    }
    const to = from + by;
    const wrote = writeAttribute(
      ctx.writer,
      target,
      slug,
      to <= 0 ? undefined : to,
      `attributes pinned, ${slug} not changed`,
    );
    const output = { ok: true as const, slug, from, to: Math.max(0, to), skipped: !wrote };
    return {
      ok: true,
      type: wrote ? "attributeChanged" : "stepSkipped",
      payload: { kind: wrote ? "attributeChanged" : "stepSkipped", target, slug, from, to: output.to, output },
      output,
      perceiverIds: [target],
      actorEntityId: target,
    };
  },
});

import type { RollRecord, Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { degreeOf } from "../check.ts";
import { effective } from "../effective.ts";
import { rollD20 } from "../rolls.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export default defineStep({
  kind: "check",
  preconditions: (state: WorldState, actor: string, step: Step) => {
    const who = whoOf(step, actor);
    const roller = requireCreature(state, who);
    if (!roller.ok) {
      return roller;
    }
    const vs = step.params["vs"];
    if (vs && typeof vs === "object" && vs !== null && "target" in vs) {
      const vsTarget = (vs as { target: string }).target;
      if (!creatureOf(state, vsTarget)) {
        return { ok: false, why: `no target ${vsTarget}` };
      }
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const who = whoOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.session.working, who);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown entity ${who}`);
    }
    const stat = String(ctx.step.params["stat"] ?? "perception");
    const eff = effective(ctx.session.working, who, stat);
    let dc: number | undefined;
    const rawDc = ctx.step.params["dc"];
    if (typeof rawDc === "number") {
      dc = rawDc;
    }
    const vs = ctx.step.params["vs"];
    if (vs && typeof vs === "object" && vs !== null && "target" in vs && "dc" in vs) {
      const vsTarget = String((vs as { target: string }).target);
      const vsDc = String((vs as { dc: string }).dc);
      const dcStat = vsDc === "ac" ? "ac" : vsDc.startsWith("dc:") ? vsDc : `dc:${vsDc}`;
      dc = effective(ctx.session.working, vsTarget, dcStat).value;
    }
    const rolled = rollD20(ctx.writer.working.rng, ctx.fortune);
    ctx.writer.set(["rng"], rolled.rng);
    const total = rolled.kept + eff.value;
    const record: RollRecord = {
      formula: `1d20+${eff.value}`,
      faces: rolled.faces,
      modifiers: [
        { slug: "base", type: "untyped", selector: "all-checks", value: eff.base, source: "base" },
        ...eff.applied.map((mod) => ({
          slug: mod.slug,
          type: mod.type,
          selector: "all-checks" as const,
          value: mod.value,
          source: mod.from,
        })),
      ],
      total,
    };
    if (typeof ctx.step.params["label"] === "string") {
      record.label = ctx.step.params["label"];
    }
    let outcome: RollRecord["degree"];
    if (dc !== undefined) {
      record.dc = dc;
      record.degree = degreeOf(total, dc, rolled.kept);
      outcome = record.degree;
    }
    ctx.writer.setDice([record]);
    return {
      ok: true,
      type: "checkRolled",
      payload: { kind: "checkRolled", by: who, stat, roll: record, stepId: ctx.step.id },
      outcome,
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

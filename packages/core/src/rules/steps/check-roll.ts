import { z } from "zod";
import type { RollRecord, Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { degreeOf } from "../check.ts";
import { effective } from "../effective.ts";
import { rollD20 } from "../rolls.ts";
import type { StepRunCtx } from "../step-def.ts";
import { rejectHalt } from "../step-def.ts";

export const CheckOutput = z
  .object({
    total: z.number(),
    dc: z.number(),
    degree: z.enum(["critFailure", "failure", "success", "critSuccess"]),
    dice: z.array(z.number()),
    modifiers: z.array(z.unknown()),
  })
  .passthrough();

export function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

export function checkPreconditions(state: WorldState, actor: string, step: Step): { ok: true } | { ok: false; why: string } {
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
}

export function runCheckRoll(
  ctx: StepRunCtx,
  type: "attackRolled" | "saveRolled",
): ReturnType<typeof rejectHalt> | {
  ok: true;
  type: string;
  payload: unknown;
  output: { total: number; dc: number; degree: RollRecord["degree"]; dice: number[]; modifiers: unknown[] };
  perceiverIds: string[];
  actorEntityId: string;
} {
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
  if (dc === undefined) {
    return rejectHalt("schema", `${ctx.step.kind} needs a DC`);
  }
  const rolled = rollD20(ctx.writer.working.rng, ctx.fortune);
  ctx.writer.set(["rng"], rolled.rng);
  const total = rolled.kept + eff.value;
  const degree = degreeOf(total, dc, rolled.kept);
  const modifiers = [
    { slug: "base", type: "untyped" as const, selector: "all-checks" as const, value: eff.base, source: "base" },
    ...eff.applied.map((mod) => ({
      slug: mod.slug,
      type: mod.type,
      selector: "all-checks" as const,
      value: mod.value,
      source: mod.from,
    })),
  ];
  const record: RollRecord = {
    formula: `1d20+${eff.value}`,
    faces: rolled.faces,
    modifiers,
    total,
    dc,
    degree,
  };
  if (typeof ctx.step.params["label"] === "string") {
    record.label = ctx.step.params["label"];
  }
  ctx.writer.setDice([record]);
  const output = { total, dc, degree, dice: rolled.faces, modifiers };
  return {
    ok: true,
    type,
    payload: { kind: type, by: who, stat, roll: record, stepId: ctx.stepId, output },
    output,
    perceiverIds: [who],
    actorEntityId: who,
  };
}

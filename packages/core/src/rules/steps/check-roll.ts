import { z } from "zod";
import type { Modifier, RollRecord, Step, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { degreeOf } from "../check.ts";
import { collectStepModifiers, effective } from "../effective.ts";
import { formatD20Formula, rollD20 } from "../rolls.ts";
import type { StepRunCtx } from "../step-def.ts";
import { rejectHalt } from "../step-def.ts";

export const CheckOutput = z
  .object({
    total: z.number(),
    dc: z.number().optional(),
    degree: z.enum(["critFailure", "failure", "success", "critSuccess"]).optional(),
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
  type: "attackRolled" | "saveRolled" | "initiativeRolled",
): ReturnType<typeof rejectHalt> | {
  ok: true;
  type: string;
  payload: unknown;
  output: Record<string, unknown>;
  perceiverIds: string[];
  actorEntityId: string;
} {
  const who = whoOf(ctx.step, ctx.actor);
  const entity = creatureOf(ctx.session.working, who);
  if (!entity) {
    return rejectHalt("unknownRef", `unknown entity ${who}`);
  }
  const stat = String(ctx.step.params["stat"] ?? "perception");
  const trace = ctx.session.trace;
  const eff = effective(ctx.session.working, who, stat, trace);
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
    dc = effective(ctx.session.working, vsTarget, dcStat, trace).value;
  }
  if (dc === undefined && type !== "initiativeRolled") {
    return rejectHalt("schema", `${ctx.step.kind} needs a DC`);
  }
  const extraMods: Modifier[] = collectStepModifiers(ctx.session.working, ctx.step, who, stat, ctx.activityId, trace);
  const extra = extraMods.reduce((sum, mod) => sum + mod.value, 0);
  const rolled = rollD20(ctx.writer.working.rng, ctx.fortune);
  ctx.writer.set(["rng"], rolled.rng);
  const total = rolled.kept + eff.value + extra;
  const modifiers = [
    { slug: "base", type: "untyped" as const, selector: "all-checks" as const, value: eff.base, source: "base" },
    ...eff.applied.map((mod) => ({
      slug: mod.slug,
      type: mod.type,
      selector: "all-checks" as const,
      value: mod.value,
      source: mod.from,
    })),
    ...extraMods,
  ];
  const record: RollRecord = {
    formula: formatD20Formula(eff.value + extra),
    faces: rolled.faces,
    modifiers,
    total,
  };
  if (dc !== undefined) {
    record.dc = dc;
    record.degree = degreeOf(total, dc, rolled.kept);
  }
  if (typeof ctx.step.params["label"] === "string") {
    record.label = ctx.step.params["label"];
  }
  ctx.writer.setDice([record]);
  const output: Record<string, unknown> = {
    total,
    dice: rolled.faces,
    modifiers,
  };
  if (type === "initiativeRolled") {
    output["die"] = rolled.kept;
    output["stat"] = stat;
  } else {
    output["dc"] = dc;
    output["degree"] = record.degree;
  }
  return {
    ok: true,
    type,
    payload: { kind: type, by: who, stat, roll: record, stepId: ctx.stepId, output },
    output,
    perceiverIds: [who],
    actorEntityId: who,
  };
}

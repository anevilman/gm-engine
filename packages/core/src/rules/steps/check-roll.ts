import { z } from "zod";
import { hasAttribute } from "../../location.ts";
import { getActivityRegistry } from "../../registry.ts";
import type { Modifier, RollRecord, Step, StrikeTemplate, WorldState } from "../../types.ts";
import { creatureOf, requireCreature } from "../actors.ts";
import { activityOf, type ActivityDef } from "../activity-def.ts";
import { degreeOf } from "../check.ts";
import { effective } from "../effective.ts";
import { gridDistanceFt, rangeIncrementCount, squareOf } from "../grid.ts";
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

function strikeOn(ctx: StepRunCtx): StrikeTemplate | undefined {
  const activity = activityOf(ctx.writer.working, ctx.activityId);
  const raw = activity?.fields["strike"];
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  return raw as StrikeTemplate;
}

function countsAsAttack(ctx: StepRunCtx): boolean {
  const activity = activityOf(ctx.writer.working, ctx.activityId);
  const kind = activity?.fields.kind;
  if (typeof kind !== "string") {
    return false;
  }
  return getActivityRegistry<ActivityDef>().get(kind)?.traits?.includes("attack") === true;
}

function rangePenalty(state: WorldState, actorId: string, targetId: string, strike: StrikeTemplate): number {
  if (strike.kind !== "ranged") {
    return 0;
  }
  const from = squareOf(state.entities[actorId]);
  const to = squareOf(state.entities[targetId]);
  if (!from || !to || from.mapId !== to.mapId || !state.maps[from.mapId]?.grid) {
    return 0;
  }
  const feet = gridDistanceFt(from, to);
  const increment = strike.rangeIncrement ?? 0;
  if (feet <= 0 || increment <= 0) {
    return 0;
  }
  return -2 * (rangeIncrementCount(feet, increment) - 1);
}

function vsTarget(step: Step): string | undefined {
  const vs = step.params["vs"];
  if (vs && typeof vs === "object" && vs !== null && "target" in vs && typeof (vs as { target: unknown }).target === "string") {
    return (vs as { target: string }).target;
  }
  return undefined;
}

/** MAP, range increments, and ammo. Only attack rolls, and MAP only when the activity has the attack trait. */
function attackAdjustments(
  ctx: StepRunCtx,
  who: string,
): { ok: true; extra: number; mods: Modifier[] } | ReturnType<typeof rejectHalt> {
  const strike = strikeOn(ctx);
  const entity = creatureOf(ctx.writer.working, who);
  if (strike?.ammo) {
    if (!entity) {
      return rejectHalt("unknownRef", `unknown entity ${who}`);
    }
    const ammo = { ...(entity.fields.ammo ?? {}) };
    const left = ammo[strike.ammo] ?? 0;
    if (left <= 0) {
      return rejectHalt("invariant", "no arrows");
    }
    ammo[strike.ammo] = left - 1;
    ctx.writer.engineSet(who, "fields.ammo", ammo, "ammo pinned, arrow not spent");
  }
  const mods: Modifier[] = [];
  let extra = 0;
  if (countsAsAttack(ctx) && entity) {
    const count = entity.fields.attacksThisTurn ?? 0;
    const agile = strike?.traits.includes("agile") === true;
    const penalty = count <= 0 ? 0 : count === 1 ? (agile ? -4 : -5) : agile ? -8 : -10;
    if (penalty !== 0) {
      mods.push({ slug: "multiple-attack-penalty", type: "untyped", selector: "attack-roll", value: penalty, source: "map" });
      extra += penalty;
    }
    ctx.writer.engineSet(who, "fields.attacksThisTurn", count + 1, "attacks this turn pinned, count not increased");
    const targetId = vsTarget(ctx.step);
    if (targetId && strike) {
      const range = rangePenalty(ctx.writer.working, who, targetId, strike);
      if (range !== 0) {
        mods.push({ slug: "range-increment", type: "circumstance", selector: "attack-roll", value: range, source: "range" });
        extra += range;
      }
      if (strike.traits.includes("backstabber")) {
        const target = ctx.writer.working.entities[targetId];
        ctx.writer.engineSet(
          ctx.activityId,
          "fields.offGuard",
          target ? hasAttribute(target, "off-guard") : false,
          "off-guard pinned, not recorded",
        );
      }
    }
  }
  return { ok: true, extra, mods };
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
  const attack = type === "attackRolled" ? attackAdjustments(ctx, who) : undefined;
  if (attack && !attack.ok) {
    return attack;
  }
  const extra = attack && attack.ok ? attack.extra : 0;
  const extraMods = attack && attack.ok ? attack.mods : [];
  const rolled = rollD20(ctx.writer.working.rng, ctx.fortune);
  ctx.writer.set(["rng"], rolled.rng);
  const total = rolled.kept + eff.value + extra;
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
    ...extraMods,
  ];
  const record: RollRecord = {
    formula: extra === 0 ? `1d20+${eff.value}` : `1d20+${eff.value + extra}`,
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

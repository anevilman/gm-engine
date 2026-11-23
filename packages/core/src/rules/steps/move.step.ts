import { isCreature, resolveMapId } from "../../location.ts";
import { hasTag } from "../hooks.ts";
import type { Grid, Square, Step, WorldState } from "../../types.ts";
import { isPinnedPath } from "../../policy.ts";
import { effective } from "../effective.ts";
import { firstStepSquare, pathCostFt } from "../grid.ts";
import { creatureOf } from "../actors.ts";
import { DefaultStepOutput, defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

function whoOf(step: Step, actor: string): string {
  return typeof step.params["who"] === "string" ? step.params["who"] : actor;
}

function squareKey(x: number, y: number): string {
  return `${x},${y}`;
}

/** Player Core Remaster: Step and Crawl both require Speed of at least 10 feet. */
export function speedBelowTenFeet(state: WorldState, who: string): string | undefined {
  if (effective(state, who, "speed").value < 10) {
    return `${who} Speed is below 10`;
  }
  return undefined;
}

function readTo(step: Step): Square | undefined {
  const to = step.params["to"];
  if (!to || typeof to !== "object") {
    return undefined;
  }
  const record = to as { x?: unknown; y?: unknown };
  if (typeof record.x !== "number" || typeof record.y !== "number") {
    return undefined;
  }
  return { x: record.x, y: record.y };
}

/** Squares a creature cannot enter, and squares another creature already occupies. */
export function movementMasks(state: WorldState, mapId: string, selfId: string): { blocked: Set<string>; occupied: Set<string> } {
  const blocked = new Set<string>();
  const grid = state.maps[mapId]?.grid;
  for (const square of grid?.blocked ?? []) {
    blocked.add(squareKey(square.x, square.y));
  }
  const occupied = new Set<string>();
  for (const entity of Object.values(state.entities)) {
    if (entity.id === selfId || entity.location.kind !== "map" || entity.location.mapId !== mapId || !entity.location.at) {
      continue;
    }
    const key = squareKey(entity.location.at.x, entity.location.at.y);
    if (isCreature(entity) && !hasTag(state, entity.id, "no-occupancy")) {
      occupied.add(key);
    }
    if (entity.kind === "feature" && entity.fields.blocksMovement) {
      blocked.add(key);
    }
  }
  return { blocked, occupied };
}

export default defineStep({
  kind: "move",
  output: DefaultStepOutput,
  preconditions: (state, actor, step) => {
    const who = whoOf(step, actor);
    if (!creatureOf(state, who)) {
      return { ok: false, why: `unknown creature ${who}` };
    }
    return { ok: true };
  },
  run: (ctx: StepRunCtx) => {
    const who = whoOf(ctx.step, ctx.actor);
    const entity = creatureOf(ctx.writer.working, who);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown creature ${who}`);
    }
    const mapId = resolveMapId(ctx.writer.working, who);
    const map = mapId ? ctx.writer.working.maps[mapId] : undefined;
    const grid: Grid | undefined = map?.grid;
    if (!mapId || !grid || entity.location.kind !== "map" || !entity.location.at) {
      return rejectHalt("illegalMove", `${who} is not on a gridded square`);
    }
    if (isPinnedPath(ctx.writer.working, who, "location")) {
      return rejectHalt("pinnedByPlayer", "location pinned, move skipped");
    }
    const rawMode = ctx.step.params["mode"];
    const mode = rawMode === "step" || rawMode === "crawl" ? rawMode : "stride";
    const fiveFoot = mode === "step" || mode === "crawl";
    const speed = effective(ctx.writer.working, who, "speed").value;
    const masks = movementMasks(ctx.writer.working, mapId, who);
    let to = readTo(ctx.step);
    if (!to && fiveFoot) {
      to = firstStepSquare(entity.location.at, grid, masks.blocked, masks.occupied);
    }
    if (!to) {
      return rejectHalt("illegalMove", fiveFoot ? `${who} has no square to ${mode}` : "stride needs a destination square");
    }
    if (mode === "step") {
      const slow = speedBelowTenFeet(ctx.writer.working, who);
      if (slow) {
        return rejectHalt("illegalMove", slow);
      }
    }
    const maxFt = fiveFoot ? 5 : speed;
    if (fiveFoot && (Math.abs(to.x - entity.location.at.x) > 1 || Math.abs(to.y - entity.location.at.y) > 1)) {
      return rejectHalt("illegalMove", mode === "crawl" ? "a Crawl is 5 feet" : "a Step is 5 feet");
    }
    const cost = pathCostFt(entity.location.at, to, maxFt, grid, masks.blocked, masks.occupied);
    if (cost === null || (fiveFoot && cost !== 5)) {
      return rejectHalt("illegalMove", `${who} cannot reach ${to.x},${to.y}`);
    }
    ctx.writer.engineSet(who, "location", { kind: "map", mapId, at: { x: to.x, y: to.y } }, "location pinned, move skipped");
    return {
      ok: true,
      type: "moved",
      payload: { kind: "moved", who, to, mode, cost },
      output: { ok: true as const },
      perceiverIds: [who],
      actorEntityId: who,
    };
  },
});

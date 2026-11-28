import type { DraftWriter } from "../draft.ts";
import { tracing } from "../trace.ts";
import { resolveMapId } from "../location.ts";
import { type ActivityEntity, type ActivityFields, type ActivityKind, type RejectReason } from "../types.ts";
import { activityOf, type ActivityDef } from "./activity-def.ts";
import { activityStartStep, forbidReason } from "./before/forbid.beforeop.ts";
import { getActivityRegistry } from "../registry.ts";
import type { StepRunCtx } from "./step-def.ts";

export interface SpawnChildArgs {
  kind: ActivityKind | string;
  actor: string;
  targets: string[];
  parent: string;
  params?: Record<string, unknown>;
  depth: number;
}

export function activityEntityId(cmdId: string, n: number): string {
  return n === 0 ? `act_${cmdId}` : `act_${cmdId}_${n}`;
}

export function nextActivityId(writer: DraftWriter, cmdId: string): string {
  let n = 0;
  while (writer.working.entities[activityEntityId(cmdId, n)]) {
    n += 1;
  }
  return activityEntityId(cmdId, n);
}

export function makeActivityEntity(args: {
  id: string;
  kind: ActivityKind | "command" | string;
  command?: string;
  actor: string;
  targets: string[];
  parent?: string;
  rootSeq: number;
  mapId: string;
  params?: Record<string, unknown>;
}): ActivityEntity {
  const fields: ActivityFields = {
    kind: args.kind,
    ...(args.command !== undefined ? { command: args.command } : {}),
    actor: args.actor,
    targets: args.targets,
    step: 0,
    done: false,
    cancelled: false,
    status: "running",
    rootSeq: args.rootSeq,
    stepsRun: 0,
    ...(args.parent !== undefined ? { parent: args.parent } : {}),
    ...(args.params ?? {}),
  };
  return {
    id: args.id,
    name: args.kind === "command" ? (args.command ?? "command") : args.kind,
    kind: "activity",
    location: { kind: "map", mapId: args.mapId },
    notes: { public: "", gm: "" },
    controller: { kind: "gm" },
    pins: [],
    fields,
  };
}

export function spawnChildActivity(
  ctx: StepRunCtx,
  args: SpawnChildArgs,
): { ok: true; activityId: string } | { ok: false; reason: RejectReason; detail: string } {
  const def = getActivityRegistry<ActivityDef>().get(args.kind);
  if (!def) {
    return { ok: false, reason: "schema", detail: `unknown activity ${args.kind}` };
  }
  const forbidden = forbidReason(ctx.writer.working, args.actor, activityStartStep(args.kind, args.actor, args.targets), ctx.session.trace);
  if (forbidden) {
    return { ok: false, reason: "invariant", detail: forbidden };
  }
  const parent = activityOf(ctx.writer.working, args.parent);
  if (!parent) {
    return { ok: false, reason: "unknownRef", detail: `unknown parent activity ${args.parent}` };
  }
  const id = nextActivityId(ctx.writer, ctx.session.cmdId);
  const mapId = resolveMapId(ctx.writer.working, args.actor) ?? ctx.writer.working.worldMapId;
  const entity = makeActivityEntity({
    id,
    kind: args.kind,
    actor: args.actor,
    targets: args.targets,
    parent: args.parent,
    rootSeq: ctx.rootSeq,
    mapId,
    params: args.params,
  });
  ctx.writer.set(["entities", id], entity);
  if (ctx.session.trace !== undefined && tracing(ctx.session.trace)) {
    ctx.session.trace.record({ kind: "activity", phase: "start", activity: String(args.kind), actor: args.actor, id });
  }
  ctx.writer.engineSet(args.parent, "fields", { ...parent.fields, status: "waiting" }, "activity pinned, waiting not set");
  return { ok: true, activityId: id };
}

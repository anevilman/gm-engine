import { resolveMapId } from "../location.ts";
import { isCreature } from "../location.ts";
import type { ActivityKind, CommandResult, Step } from "../types.ts";
import {
  activityQuery,
  actorCanAct,
  costPayable,
  unfinishedTopLevel,
  type ActivityDef,
} from "../rules/activity-def.ts";
import { getActivityRegistry } from "../registry.ts";
import { beginActivity, runQueue, type QueueOpts } from "../rules/runner.ts";
import { finishQueue, reject, runQueueSession, stampRoot, unique } from "../runtime.ts";
import type { Session } from "../draft.ts";
import type { CommandRunCtx } from "./command-def.ts";

export function beginCommandActivity(
  session: Session,
  opts: QueueOpts,
  args: {
    command: string;
    actor: string;
    targets: string[];
    params?: Record<string, unknown>;
    parent?: string;
    prepared?: Step[];
    preparedDone?: boolean;
  },
): { ok: true; activityId: string } | { ok: false; reason: import("../types.ts").RejectReason; detail: string } {
  return beginActivity(session, opts, {
    kind: "command",
    command: args.command,
    actor: args.actor,
    targets: args.targets,
    params: args.params,
    parent: args.parent,
    prepared: args.prepared,
    preparedDone: args.preparedDone,
  });
}

export function launchActivity(
  ctx: CommandRunCtx,
  args: {
    kind: ActivityKind | string;
    actor: string;
    targets: string[];
    params?: Record<string, unknown>;
    wrapType: string;
    wrapPayload: unknown;
    skipCanAct?: boolean;
  },
): CommandResult {
  const def = getActivityRegistry<ActivityDef>().get(args.kind);
  if (!def) {
    return reject("schema", `unknown activity ${args.kind}`);
  }
  if (!ctx.state.entities[args.actor]) {
    return reject("unknownRef", `unknown entity ${args.actor}`);
  }
  for (const id of args.targets) {
    if (!ctx.state.entities[id]) {
      return reject("unknownRef", `unknown entity ${id}`);
    }
  }
  const cost = def.cost;
  const free = !cost || "free" in cost;
  if (!args.skipCanAct && !free) {
    const can = actorCanAct(ctx.state, args.actor);
    if (!can.ok) {
      return reject("invariant", can.why);
    }
  }
  const pay = costPayable(ctx.state, args.actor, cost);
  if (!pay.ok) {
    return reject("noActions", pay.why);
  }
  if (unfinishedTopLevel(ctx.state, args.actor)) {
    return reject("actionPending", `${args.actor} already has an activity in flight`);
  }
  if (def.requirements) {
    const query = activityQuery(ctx.state, args.actor, args.targets);
    if ("ok" in query && query.ok === false) {
      return reject("invariant", query.why);
    }
    if (!("ok" in query)) {
      const req = def.requirements(query);
      if (req !== true) {
        return reject("invariant", req);
      }
    }
  }
  const actorEntity = ctx.state.entities[args.actor];
  if (!actorEntity) {
    return reject("unknownRef", `unknown entity ${args.actor}`);
  }
  const params: Record<string, unknown> = { ...(args.params ?? {}) };
  if (isCreature(actorEntity) && (args.kind === "strike" || args.kind === "power-attack")) {
    params["strikes"] = actorEntity.fields.strikes;
  }
  if (args.kind === "end-turn" && ctx.state.encounter) {
    params["encounterOrder"] = ctx.state.encounter.order;
    params["encounterTurnIndex"] = ctx.state.encounter.turnIndex;
  }
  const session = runQueueSession(ctx);
  const rootSeq = ctx.state.version + 1;
  const begun = beginActivity(
    session,
    stampRoot(
      {
        actor: args.actor,
        rootSeq,
        wrapRoot: {
          type: args.wrapType,
          payload: args.wrapPayload,
          perceiverMapIds: unique([resolveMapId(ctx.state, args.actor), ...args.targets.map((id) => resolveMapId(ctx.state, id))]),
          actorEntityId: args.actor,
        },
      },
      ctx.env,
      ctx.authority,
    ),
    { kind: args.kind, actor: args.actor, targets: args.targets, params },
  );
  if (!begun.ok) {
    return reject(begun.reason, begun.detail);
  }
  const halt = runQueue(
    session,
    stampRoot({ actor: args.actor, rootSeq, causedBy: rootSeq }, ctx.env, ctx.authority),
  );
  return finishQueue(ctx.state, session, halt, ctx.visibility);
}

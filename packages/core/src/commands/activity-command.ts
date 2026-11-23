import { resolveMapId } from "../location.ts";
import type { ActivityKind, CommandResult, Step } from "../types.ts";
import { prepareActivity, type ActivityDef } from "../rules/activity-def.ts";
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
  const prepared = prepareActivity(ctx.state, def, {
    actor: args.actor,
    targets: args.targets,
    params: args.params,
    skipCanAct: args.skipCanAct,
    trace: ctx.trace,
  });
  if (!prepared.ok) {
    return reject(prepared.reason, prepared.detail);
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
    { kind: args.kind, actor: args.actor, targets: args.targets, params: prepared.params },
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

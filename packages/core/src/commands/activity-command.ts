import { resolveMapId } from "../location.ts";
import { isCreature } from "../location.ts";
import type { ActivityKind, CommandResult, RejectReason, Step, StrikeTemplate } from "../types.ts";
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

function resolveWeapon(
  strikes: readonly StrikeTemplate[],
  weapon: unknown,
): { ok: true; strike?: StrikeTemplate } | { ok: false; reason: RejectReason; detail: string } {
  if (typeof weapon !== "string") {
    return { ok: true, strike: strikes[0] };
  }
  const want = weapon.toLowerCase();
  const byId = strikes.filter((item) => item.id.toLowerCase() === want);
  if (byId.length === 1) {
    return { ok: true, strike: byId[0] };
  }
  const byName = strikes.filter((item) => item.name.toLowerCase() === want);
  if (byId.length === 0 && byName.length === 1) {
    return { ok: true, strike: byName[0] };
  }
  if (byId.length === 0 && byName.length === 0) {
    return { ok: false, reason: "unknownRef", detail: `unknown strike ${weapon}` };
  }
  return { ok: false, reason: "invariant", detail: `ambiguous strike ${weapon}` };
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
  const reaction = cost !== undefined && "reaction" in cost;
  if (!args.skipCanAct && !free) {
    const can = actorCanAct(ctx.state, args.actor);
    if (!can.ok) {
      return reject("invariant", can.why);
    }
  }
  const encounter = ctx.state.encounter;
  if (encounter) {
    const current = encounter.order[encounter.turnIndex];
    if (encounter.order.includes(args.actor) && current !== args.actor && !reaction && !free) {
      return reject("notYourTurn", `${args.actor} is not the current turn`);
    }
  }
  const pay = costPayable(ctx.state, args.actor, cost);
  if (!pay.ok) {
    return reject("noActions", pay.why);
  }
  if (unfinishedTopLevel(ctx.state, args.actor)) {
    return reject("actionPending", `${args.actor} already has an activity in flight`);
  }
  const actorEntity = ctx.state.entities[args.actor];
  if (!actorEntity) {
    return reject("unknownRef", `unknown entity ${args.actor}`);
  }
  const params: Record<string, unknown> = { ...(args.params ?? {}) };
  if (isCreature(actorEntity) && (args.kind === "strike" || args.kind === "power-attack")) {
    params["strikes"] = actorEntity.fields.strikes;
    const pool =
      args.kind === "power-attack" && typeof args.params?.["weapon"] !== "string"
        ? actorEntity.fields.strikes.filter((item) => item.kind === "melee")
        : actorEntity.fields.strikes;
    const picked = resolveWeapon(pool.length > 0 ? pool : actorEntity.fields.strikes, args.params?.["weapon"]);
    if (!picked.ok) {
      return reject(picked.reason, picked.detail);
    }
    if (args.kind === "power-attack" && picked.strike && picked.strike.kind !== "melee") {
      return reject("invariant", "Power Attack requires a melee weapon");
    }
    if (picked.strike && typeof args.params?.["weapon"] !== "object") {
      params["strike"] = picked.strike;
    }
  }
  if (def.requirements) {
    const query = activityQuery(ctx.state, args.actor, args.targets, params);
    if ("ok" in query && query.ok === false) {
      return reject("invariant", query.why);
    }
    if (!("ok" in query)) {
      const req = def.requirements(query);
      if (req !== true) {
        if (typeof req === "string") {
          return reject("invariant", req);
        }
        return reject(req.reason, req.detail);
      }
    }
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

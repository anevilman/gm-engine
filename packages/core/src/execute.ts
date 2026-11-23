import "./registry.generated.ts";
import { getCommandRegistry } from "./registry.ts";
import { parseEnvelope } from "./commands/schemas.ts";
import type { CommandDef } from "./commands/command-def.ts";
import { Session } from "./draft.ts";
import { resolveMapId } from "./location.ts";
import { policy } from "./policy.ts";
import { beginCommandActivity } from "./commands/activity-command.ts";
import { runQueue } from "./rules/runner.ts";
import { authorityFor, finishQueue, fromPolicy, reject, stampRoot, unique, WORLD_MAP_ID } from "./runtime.ts";
import type { TemplateRecord } from "./templates.ts";
import { shippedTemplates } from "./templates.ts";
import type { CommandResult, WorldState } from "./types.ts";
import type { DamageOpts } from "./rules/damage.ts";
import { tracing, type Trace } from "./trace.ts";

export interface ExecuteOptions {
  templates?: readonly TemplateRecord[];
  /** Observer. Omitted means the command does no trace work. */
  trace?: Trace;
}

/**
 * Policy, then the handler, then hard invariants.
 * `undo` / `rewind` return a directive; they do not append events.
 * Override applies inner patches and fires no consequences.
 */
export function execute(state: WorldState, input: unknown, options?: ExecuteOptions): CommandResult {
  const result = executeCommand(state, input, options);
  const trace = options?.trace;
  if (trace !== undefined && !result.ok && tracing(trace)) {
    trace.record({ kind: "reject", reason: result.reason, detail: result.detail });
  }
  return result;
}

function executeCommand(state: WorldState, input: unknown, options?: ExecuteOptions): CommandResult {
  const parsed = parseEnvelope(input);
  if (!parsed.ok) {
    return reject("schema", parsed.detail);
  }
  const env = parsed.envelope;
  if (env.expectedVersion !== undefined && env.expectedVersion !== state.version) {
    return reject("staleVersion", `expected version ${env.expectedVersion} but state is ${state.version}`);
  }
  const denied = fromPolicy(policy(state, env.source, env.actor, env.command));
  if (denied) {
    return denied;
  }
  let visibility = env.visibility;
  if (env.command.kind === "roll") {
    visibility = env.command.visibility ?? (env.source === "ai" ? "gm" : env.visibility);
  }
  const def = getCommandRegistry<CommandDef>().get(env.command.kind);
  if (!def) {
    return reject("schema", "unsupported command");
  }
  const ctx = {
    state,
    env,
    command: env.command,
    authority: authorityFor(env.source, false),
    visibility,
    asOverride: false as const,
    templates: options?.templates ?? shippedTemplates(),
  };
  if (options?.trace) {
    return def.run({ ...ctx, trace: options.trace });
  }
  return def.run(ctx);
}

/**
 * Apply damage through the command-owned activity so World hooks still fire.
 * Used by tests; production uses the `damage` command.
 */
export function applyDamage(state: WorldState, target: string, opts: DamageOpts): CommandResult {
  const cmdIdValue = `dmg${state.version + 1}`;
  const session = new Session(cmdIdValue, state, false);
  const rootSeq = state.version + 1;
  const begun = beginCommandActivity(
    session,
    stampRoot(
      {
        actor: target,
        rootSeq,
        wrapRoot: {
          type: "damage",
          payload: { kind: "damage", target, amount: opts.amount, type: opts.type ?? "untyped", ...(opts.nonlethal ? { nonlethal: true } : {}) },
          perceiverMapIds: unique([resolveMapId(state, target) ?? WORLD_MAP_ID]),
          actorEntityId: target,
        },
      },
      {
        cmdId: cmdIdValue,
        source: "engine",
        actor: { kind: "engine" },
        command: { kind: "damage", target, amount: opts.amount, type: opts.type ?? "untyped" },
        visibility: "all",
      },
      "engine",
    ),
    {
      command: "damage",
      actor: target,
      targets: [target],
      params: {
        amount: opts.amount,
        damageType: opts.type ?? "untyped",
        type: opts.type ?? "untyped",
        ...(opts.nonlethal === true ? { nonlethal: true } : {}),
        ...(opts.crit === true ? { crit: true } : {}),
      },
    },
  );
  if (!begun.ok) {
    return reject(begun.reason, begun.detail);
  }
  const halt = runQueue(
    session,
    stampRoot({ actor: target, rootSeq, causedBy: rootSeq }, {
      cmdId: cmdIdValue,
      source: "engine",
      actor: { kind: "engine" },
      command: { kind: "damage", target, amount: opts.amount, type: opts.type ?? "untyped" },
      visibility: "all",
    }, "engine"),
  );
  return finishQueue(state, session, halt, "all");
}

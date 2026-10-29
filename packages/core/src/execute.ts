import "./registry.generated.ts";
import { getCommandRegistry } from "./registry.ts";
import { parseEnvelope } from "./commands/schemas.ts";
import type { CommandDef } from "./commands/command-def.ts";
import { Session } from "./draft.ts";
import { resolveMapId } from "./location.ts";
import { policy } from "./policy.ts";
import { afterDamage } from "./rules/consequences.ts";
import { applyDamage as writeDamage, type DamageOpts } from "./rules/damage.ts";
import { authorityFor, finalize, fromPolicy, reject, WORLD_MAP_ID } from "./runtime.ts";
import type { CommandResult, WorldState } from "./types.ts";

/**
 * Policy, then the handler, then hard invariants.
 * `undo` / `rewind` return a directive; they do not append events.
 * Override applies inner patches and fires no consequences.
 */
export function execute(state: WorldState, input: unknown): CommandResult {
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
  return def.run({
    state,
    env,
    command: env.command,
    authority: authorityFor(env.source, false),
    visibility,
    asOverride: false,
  });
}

/**
 * Apply damage as an engine event (no command). Used by tests in M2; M3/M5 reuse
 * the writer-level helper in `rules/damage.ts`.
 */
export function applyDamage(state: WorldState, target: string, opts: DamageOpts): CommandResult {
  const cmdIdValue = `dmg${state.version + 1}`;
  const session = new Session(cmdIdValue, state, false);
  const writer = session.begin();
  const applied = writeDamage(writer, target, opts);
  if ("ok" in applied) {
    return reject("unknownRef", applied.detail);
  }
  const payload: Record<string, unknown> = {
    kind: "damageDealt",
    target,
    raw: opts.amount,
    afterIwr: opts.amount,
    crit: opts.crit === true,
  };
  if (opts.type !== undefined) {
    payload["type"] = opts.type;
  }
  if (opts.nonlethal !== undefined) {
    payload["nonlethal"] = opts.nonlethal;
  }
  session.commit(writer, {
    type: "damageDealt",
    payload,
    eventCmdId: cmdIdValue,
    perceiverMapIds: [resolveMapId(writer.working, target) ?? WORLD_MAP_ID],
    actorEntityId: target,
    source: "engine",
    actor: { kind: "engine" },
    authority: "engine",
  });
  afterDamage(session, applied);
  return finalize(state, session, "all");
}

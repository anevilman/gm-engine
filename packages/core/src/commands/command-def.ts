import type { Authority, Command, CommandEnvelope, CommandResult, Visibility, WorldState } from "../types.ts";

export interface CommandRunCtx {
  state: WorldState;
  env: CommandEnvelope;
  authority: Authority;
  visibility: Visibility;
  /** True when this command is the inner command of an override. */
  asOverride: boolean;
}

export interface CommandDef {
  kind: string;
  run: (ctx: CommandRunCtx & { command: Command }) => CommandResult;
}

export function defineCommand<K extends Command["kind"]>(def: {
  kind: K;
  run: (ctx: CommandRunCtx & { command: Extract<Command, { kind: K }> }) => CommandResult;
}): CommandDef {
  return {
    kind: def.kind,
    run: (ctx) => {
      if (ctx.command.kind !== def.kind) {
        return { ok: false, reason: "schema", detail: `expected ${def.kind}` };
      }
      return def.run(ctx as CommandRunCtx & { command: Extract<Command, { kind: K }> });
    },
  };
}

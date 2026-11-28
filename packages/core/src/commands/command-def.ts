import type { GeneratorCatalog } from "../generators/types.ts";
import type { ActivityView, RunResult } from "../rules/activity-def.ts";
import type { TemplateRecord } from "../templates.ts";
import type { Trace } from "../trace.ts";
import type { Authority, Command, CommandEnvelope, CommandResult, Visibility, WorldState } from "../types.ts";

export interface CommandRunCtx {
  state: WorldState;
  env: CommandEnvelope;
  authority: Authority;
  visibility: Visibility;
  /** True when this command is the inner command of an override. */
  asOverride: boolean;
  /** Template rows visible to this command. Absent means the shipped catalog. */
  templates?: readonly TemplateRecord[];
  /** Generator tables for `runGenerator` and `createWorld`. Absent means the command cannot roll. */
  generators?: GeneratorCatalog;
  /** Present only when a debug subscriber asked for an engine trace. */
  trace?: Trace;
}

export type SlashParse = (
  tokens: string[],
  state: WorldState,
) => { ok: true; command: Command } | { ok: false; detail: string };

export interface CommandSlash {
  usage: string;
  parse: SlashParse;
}

export interface CommandDef {
  kind: string;
  run: (ctx: CommandRunCtx & { command: Command }) => CommandResult;
  slash?: CommandSlash;
  steps?: (a: ActivityView, step: number) => RunResult | undefined;
}

export function defineCommand<K extends Command["kind"]>(def: {
  kind: K;
  run: (ctx: CommandRunCtx & { command: Extract<Command, { kind: K }> }) => CommandResult;
  slash?: CommandSlash;
  steps?: (a: ActivityView, step: number) => RunResult | undefined;
}): CommandDef {
  return {
    kind: def.kind,
    slash: def.slash,
    steps: def.steps,
    run: (ctx) => {
      if (ctx.command.kind !== def.kind) {
        return { ok: false, reason: "schema", detail: `expected ${def.kind}` };
      }
      return def.run(ctx as CommandRunCtx & { command: Extract<Command, { kind: K }> });
    },
  };
}

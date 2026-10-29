import { normalizeState } from "../canonical.ts";
import { isPlayerOnly, isSenselessOverride } from "../policy.ts";
import { applyPatches, recordSet } from "../patch.ts";
import { hardInvariants } from "../invariants.ts";
import { getCommandRegistry } from "../registry.ts";
import { NOT_OVERRIDABLE, reject } from "../runtime.ts";
import type { Command, CommandResult } from "../types.ts";
import { defineCommand, type CommandDef } from "./command-def.ts";

function pinPathFor(command: Command): string | null {
  if (command.kind === "setField") {
    return command.path;
  }
  if (command.kind === "editNotes") {
    return command.which === "persona" ? "persona" : `notes.${command.which}`;
  }
  if (command.kind === "moveEntity") {
    return "location";
  }
  if (command.kind === "addEffect" || command.kind === "removeEffect" || command.kind === "killEntity") {
    return "fields.effects";
  }
  return null;
}

function pinTargetId(command: Command): string | undefined {
  if ("id" in command && typeof command.id === "string") {
    return command.id;
  }
  if ("target" in command && typeof command.target === "string") {
    return command.target;
  }
  return undefined;
}

export default defineCommand({
  kind: "override",
  run: (ctx) => {
    const command = ctx.command;
    const inner = command.inner;
    if (inner.kind === "override" || inner.kind === "undo" || inner.kind === "rewind") {
      return reject("schema", `cannot override ${inner.kind}`);
    }
    if (isSenselessOverride(inner.kind) || NOT_OVERRIDABLE.has(inner.kind)) {
      return reject("schema", `overriding ${inner.kind} makes no sense; use setField/addEffect override`);
    }
    if (ctx.env.source === "ai" && isPlayerOnly(inner.kind)) {
      return reject("requiresOverride", "only a player can do that");
    }
    const def = getCommandRegistry<CommandDef>().get(inner.kind);
    if (!def) {
      return reject("schema", `unsupported command ${inner.kind}`);
    }
    const planned = def.run({
      state: ctx.state,
      env: ctx.env,
      command: inner,
      authority: "override",
      visibility: ctx.env.visibility,
      asOverride: true,
    });
    if (!planned.ok) {
      return planned;
    }
    if (!command.pin) {
      return planned;
    }
    return pinPrimary(planned, inner);
  },
});

function pinPrimary(planned: Extract<CommandResult, { ok: true }>, inner: Command): CommandResult {
  const path = pinPathFor(inner);
  const id = pinTargetId(inner);
  if (!path || id === undefined) {
    return reject("invariant", "pin on override requires a field path");
  }
  const after = planned.state;
  const entity = after.entities[id];
  if (!entity) {
    return reject("invariant", "pin target is not an entity");
  }
  if (entity.pins.includes(path)) {
    return planned;
  }
  const recorded = recordSet(after, ["entities", id, "pins"], [...entity.pins, path]);
  const primary = planned.events[0];
  if (!primary) {
    return planned;
  }
  primary.patches = [...primary.patches, recorded.patch];
  primary.inversePatches = [...primary.inversePatches, recorded.inverse];
  const next = normalizeState({ ...applyPatches(after, [recorded.patch]), version: after.version });
  const hard = hardInvariants(next);
  if (!hard.ok) {
    return hard;
  }
  return { ...planned, events: [primary, ...planned.events.slice(1)], state: next };
}

import { z } from "zod";
import { realizeEntry, type GenHost } from "../../generators/runner.ts";
import type { AttachSpec } from "../../generators/types.ts";
import { defineStep, rejectHalt } from "../step-def.ts";

function attachOf(value: unknown): AttachSpec | undefined {
  if (value === "loose" || value === "child" || value === "unparented") {
    return value;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const ancestor = (value as { ancestor?: unknown }).ancestor;
    if (typeof ancestor === "string" && ancestor.length > 0) {
      return { ancestor };
    }
  }
  return undefined;
}

export default defineStep({
  kind: "generate",
  output: z
    .object({
      ok: z.literal(true),
      createdId: z.string(),
      output: z.enum(["map", "entity", "attribute"]),
      generatorId: z.string(),
      entryIndex: z.number().int().nonnegative(),
    })
    .passthrough(),
  preconditions: () => ({ ok: true }),
  run: (ctx) => {
    const generatorId = ctx.step.params["generatorId"];
    const entryIndex = ctx.step.params["entryIndex"];
    const hostId = ctx.step.params["hostId"];
    const hostKind = ctx.step.params["hostKind"];
    const depth = ctx.step.params["depth"];
    if (typeof generatorId !== "string" || generatorId.length === 0) {
      return rejectHalt("schema", "generate needs a generator id");
    }
    if (typeof entryIndex !== "number" || !Number.isInteger(entryIndex) || entryIndex < 0) {
      return rejectHalt("schema", "generate needs an entry index");
    }
    if (typeof hostId !== "string" || hostId.length === 0) {
      return rejectHalt("schema", "generate needs a host");
    }
    if (hostKind !== "map" && hostKind !== "entity") {
      return rejectHalt("schema", "generate host kind must be map or entity");
    }
    const host: GenHost = { kind: hostKind, id: hostId };
    const attach = attachOf(ctx.step.params["attach"]);
    const placed = realizeEntry(ctx.writer, {
      cmdId: ctx.session.cmdId,
      generatorId,
      entryIndex,
      host,
      depth: typeof depth === "number" ? depth : 0,
      ...(attach !== undefined ? { attach } : {}),
    });
    if (!placed.ok) {
      return placed;
    }
    const output = {
      ok: true as const,
      createdId: placed.createdId,
      output: placed.output,
      generatorId,
      entryIndex,
    };
    return {
      ok: true,
      type: "generated",
      payload: { createdId: placed.createdId, output: placed.output, generatorId, entryIndex },
      output,
      perceiverIds: placed.output === "attribute" ? [hostId] : [placed.createdId, hostId],
      actorEntityId: ctx.actor,
    };
  },
});

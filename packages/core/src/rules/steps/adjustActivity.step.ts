import { z } from "zod";
import { activityOf } from "../activity-def.ts";
import { defineStep, rejectHalt, type StepRunCtx } from "../step-def.ts";

export const AdjustActivityOutput = z
  .object({
    field: z.string(),
    from: z.unknown(),
    to: z.unknown(),
  })
  .passthrough();

function readPath(record: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".").filter((part) => part.length > 0);
  let cursor: unknown = record;
  for (const part of parts) {
    if (cursor === null || typeof cursor !== "object") {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

function writePath(record: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const parts = path.split(".").filter((part) => part.length > 0);
  if (parts.length === 0) {
    return record;
  }
  const next = { ...record };
  let cursor: Record<string, unknown> = next;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i] ?? "";
    const child = cursor[part];
    const copy =
      child !== null && typeof child === "object" && !Array.isArray(child)
        ? { ...(child as Record<string, unknown>) }
        : {};
    cursor[part] = copy;
    cursor = copy;
  }
  const last = parts[parts.length - 1] ?? "";
  cursor[last] = value;
  return next;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export default defineStep({
  kind: "adjustActivity",
  output: AdjustActivityOutput,
  preconditions: () => ({ ok: true }),
  run: (ctx: StepRunCtx) => {
    const raw = String(ctx.step.params["activity"] ?? "");
    const id =
      raw === "$activity" || raw === "" || !activityOf(ctx.writer.working, raw)
        ? raw === "$parent"
          ? (activityOf(ctx.writer.working, ctx.activityId)?.fields.parent ?? ctx.activityId)
          : ctx.activityId
        : raw;
    const entity = activityOf(ctx.writer.working, id);
    if (!entity) {
      return rejectHalt("unknownRef", `unknown activity ${id}`);
    }
    const field = String(ctx.step.params["field"] ?? "");
    if (!field) {
      return rejectHalt("schema", "adjustActivity needs a field");
    }
    const op = ctx.step.params["op"];
    if (op !== "set" && op !== "add" && op !== "sub" && op !== "min") {
      return rejectHalt("schema", "adjustActivity op must be set|add|sub|min");
    }
    const from = readPath(entity.fields as Record<string, unknown>, field);
    let to: unknown = ctx.step.params["value"];
    if (op === "add") {
      to = asNumber(from) + asNumber(to);
    } else if (op === "sub") {
      to = asNumber(from) - asNumber(to);
    } else if (op === "min") {
      to = Math.min(asNumber(from), asNumber(to));
    }
    const next = writePath(entity.fields as Record<string, unknown>, field, to);
    ctx.writer.engineSet(id, "fields", next, `${field} pinned, activity write skipped`);
    const output = { field, from, to };
    return {
      ok: true,
      type: "activityAdjusted",
      payload: { kind: "activityAdjusted", activity: id, ...output },
      output,
      perceiverIds: [entity.fields.actor],
      actorEntityId: entity.fields.actor,
    };
  },
});

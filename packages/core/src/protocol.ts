import { z } from "zod";
import { CommandEnvelopeSchema } from "./commands/schemas.ts";
import { TraceEntrySchema } from "./trace.ts";

/** Client → server WebSocket messages. */
export const ClientUpSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("command"),
      envelope: CommandEnvelopeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("sync"),
      after: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal("debug"),
      enabled: z.boolean(),
    })
    .strict(),
]);

export type ClientUp = z.infer<typeof ClientUpSchema>;

const EventWireSchema = z
  .object({
    seq: z.number().int().nonnegative(),
  })
  .passthrough();

const CommandResultWireSchema = z.union([
  z
    .object({
      ok: z.literal(true),
      events: z.array(EventWireSchema).optional(),
      resync: z.boolean().optional(),
    })
    .passthrough(),
  z
    .object({
      ok: z.literal(false),
      reason: z.string(),
      detail: z.string(),
    })
    .passthrough(),
]);

/** Server → client WebSocket messages. */
export const ServerDownSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("events"),
      events: z.array(EventWireSchema),
    })
    .strict(),
  z.object({ type: z.literal("resync") }).strict(),
  z
    .object({
      type: z.literal("result"),
      cmdId: z.string().min(1),
      result: CommandResultWireSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("error"),
      detail: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("trace"),
      commandId: z.string().min(1),
      source: z.string().min(1),
      ok: z.boolean(),
      entries: z.array(TraceEntrySchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("linking"),
      running: z.boolean(),
      done: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      error: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("detailItem"),
      running: z.boolean(),
      id: z.string().min(1).optional(),
      ok: z.boolean().optional(),
      error: z.string().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
    })
    .strict(),
]);

export type ServerDown = z.infer<typeof ServerDownSchema>;

export function parseClientUp(input: unknown): { ok: true; message: ClientUp } | { ok: false; detail: string } {
  const parsed = ClientUpSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, detail: parsed.error.issues.map((issue) => issue.message).join("; ") || "invalid message" };
  }
  return { ok: true, message: parsed.data };
}

export function parseServerDown(input: unknown): { ok: true; message: ServerDown } | { ok: false; detail: string } {
  const parsed = ServerDownSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, detail: parsed.error.issues.map((issue) => issue.message).join("; ") || "invalid message" };
  }
  return { ok: true, message: parsed.data };
}

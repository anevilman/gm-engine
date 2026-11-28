import { z } from "zod";

/**
 * Optional engine trace. Plain JSON. Never stored, never read by a rule.
 * Call sites build entries only after `tracing(trace)` is true, so a missing
 * tracer does no string work and allocates no entries.
 */
const ParamSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const ModRowSchema = z
  .object({
    slug: z.string(),
    type: z.string(),
    value: z.number(),
  })
  .strict();

export const TraceEntrySchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("step"),
      phase: z.enum(["pop", "run", "skip"]),
      step: z.string(),
      depth: z.number().int().nonnegative(),
      actor: z.string(),
      activityId: z.string().optional(),
      params: z.record(z.string(), ParamSchema).optional(),
      why: z.string().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("activity"),
      phase: z.enum(["start", "end"]),
      activity: z.string(),
      actor: z.string(),
      id: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("hook"),
      matched: z.boolean(),
      source: z.string(),
      hook: z.string(),
      reach: z.string().optional(),
      step: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("modifiers"),
      stat: z.string(),
      total: z.number(),
      applied: z.array(ModRowSchema),
      suppressed: z.array(ModRowSchema.extend({ why: z.string() })),
    })
    .strict(),
  z
    .object({
      kind: z.literal("before"),
      op: z.string(),
      outcome: z.string(),
      amount: z.number().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("roll"),
      formula: z.string(),
      faces: z.array(z.number()),
      total: z.number(),
      dc: z.number().optional(),
      degree: z.string().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("reaction"),
      phase: z.enum(["offered", "decided"]),
      label: z.string().optional(),
      choice: z.string().optional(),
      actor: z.string().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("pause"),
      pause: z.enum(["needsDecision", "reaction"]),
      prompt: z.string(),
      decisionId: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("timing"),
      at: z.enum(["turnStart", "turnEnd", "expire"]),
      actor: z.string(),
      detail: z.string().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("reject"),
      reason: z.string(),
      detail: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("denial"),
      command: z.string(),
      actor: z.string(),
      reason: z.string(),
      detail: z.string(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("event"),
      type: z.string(),
      payload: z.record(z.string(), z.unknown()),
    })
    .strict(),
]);

export type TraceEntry = z.infer<typeof TraceEntrySchema>;

export interface Trace {
  record(entry: TraceEntry): void;
}

/** Counts tracer objects created by `createEngineTrace`. Tests reset it. */
let tracesCreated = 0;

export function engineTracesCreated(): number {
  return tracesCreated;
}

export function resetEngineTracesCreated(): void {
  tracesCreated = 0;
}

/**
 * Counts debug-only work. `work` increments when a tracer is present and a
 * call site enters its trace branch. `summarize` and `compact` increment
 * inside the helpers that build strings. All stay at 0 when no tracer is passed.
 */
export const traceProbe = { work: 0, summarize: 0, compact: 0 };

export function resetTraceProbe(): void {
  traceProbe.work = 0;
  traceProbe.summarize = 0;
  traceProbe.compact = 0;
}

/** True only when a tracer is attached. The false path does not increment the probe. */
export function tracing(trace: Trace | undefined): trace is Trace {
  if (trace === undefined) {
    return false;
  }
  traceProbe.work += 1;
  return true;
}

export function createEngineTrace(): { trace: Trace; entries: TraceEntry[] } {
  tracesCreated += 1;
  const entries: TraceEntry[] = [];
  return {
    entries,
    trace: {
      record(entry) {
        entries.push(entry);
      },
    },
  };
}

function short(value: string): string {
  return value.length > 80 ? `${value.slice(0, 77)}...` : value;
}

/** Primitive params summary. Increments the probe; call only while tracing. */
export function summarizeParams(params: Record<string, unknown>): Record<string, string | number | boolean | null> {
  traceProbe.summarize += 1;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === null || typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
      continue;
    }
    if (typeof value === "string") {
      out[key] = short(value);
      continue;
    }
    if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) {
      out[key] = short(value.map(String).join(","));
      continue;
    }
    if (typeof value === "object") {
      const rec = value as Record<string, unknown>;
      const label = rec["name"] ?? rec["id"] ?? rec["kind"] ?? rec["type"];
      if (typeof label === "string" || typeof label === "number") {
        out[key] = typeof label === "string" ? short(label) : label;
      }
    }
  }
  return out;
}

/** Shallow event payload. Increments the probe; call only while tracing. */
export function compactPayload(value: unknown): Record<string, unknown> {
  traceProbe.compact += 1;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { value: value === undefined ? null : value };
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === undefined) {
      continue;
    }
    if (item === null || typeof item === "number" || typeof item === "boolean") {
      out[key] = item;
      continue;
    }
    if (typeof item === "string") {
      out[key] = item.length > 120 ? `${item.slice(0, 117)}...` : item;
      continue;
    }
    if (Array.isArray(item)) {
      if (item.every((entry) => entry === null || typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean")) {
        out[key] = item.slice(0, 8);
      } else {
        out[key] = item.length;
      }
      continue;
    }
    if (typeof item === "object") {
      const brief: Record<string, unknown> = {};
      for (const [childKey, child] of Object.entries(item as Record<string, unknown>)) {
        if (child === null || typeof child === "string" || typeof child === "number" || typeof child === "boolean") {
          brief[childKey] = typeof child === "string" && child.length > 80 ? `${child.slice(0, 77)}...` : child;
        }
      }
      out[key] = brief;
    }
  }
  return out;
}

import { describe, expect, test } from "bun:test";
import { ClientUpSchema, ServerDownSchema } from "@gm-engine/core";

const envelope = {
  cmdId: "c1",
  source: "player" as const,
  actor: { kind: "gm" as const },
  visibility: "all" as const,
  command: { kind: "say" as const, speaker: "gm", text: "hi" },
};

describe("websocket protocol zod", () => {
  test("accepts valid up messages", () => {
    expect(ClientUpSchema.safeParse({ type: "sync", after: 0 }).success).toBe(true);
    expect(ClientUpSchema.safeParse({ type: "command", envelope }).success).toBe(true);
    expect(ClientUpSchema.safeParse({ type: "debug", enabled: true }).success).toBe(true);
    expect(ClientUpSchema.safeParse({ type: "debug", enabled: false }).success).toBe(true);
  });

  test("rejects invalid up messages", () => {
    expect(ClientUpSchema.safeParse({ type: "sync", after: -1 }).success).toBe(false);
    expect(ClientUpSchema.safeParse({ type: "sync" }).success).toBe(false);
    expect(ClientUpSchema.safeParse({ type: "command" }).success).toBe(false);
    expect(ClientUpSchema.safeParse({ type: "events", events: [] }).success).toBe(false);
    expect(ClientUpSchema.safeParse({ type: "resync" }).success).toBe(false);
    expect(ClientUpSchema.safeParse({ type: "debug" }).success).toBe(false);
    expect(
      ClientUpSchema.safeParse({
        type: "command",
        envelope: { ...envelope, source: "ai", actor: { kind: "gm" } },
      }).success,
    ).toBe(false);
  });

  test("accepts valid down messages", () => {
    expect(ServerDownSchema.safeParse({ type: "events", events: [] }).success).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "events", events: [{ seq: 1, extra: true }] }).success).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "resync" }).success).toBe(true);
    expect(
      ServerDownSchema.safeParse({
        type: "result",
        cmdId: "c1",
        result: { ok: true, events: [{ seq: 1 }] },
      }).success,
    ).toBe(true);
    expect(
      ServerDownSchema.safeParse({
        type: "result",
        cmdId: "c1",
        result: { ok: false, reason: "schema", detail: "nope" },
      }).success,
    ).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "error", detail: "bad json" }).success).toBe(true);
    expect(
      ServerDownSchema.safeParse({
        type: "trace",
        commandId: "c1",
        source: "player",
        ok: false,
        entries: [{ kind: "reject", reason: "invariant", detail: "prone" }],
      }).success,
    ).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "linking", running: true, done: 1, total: 4 }).success).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "linking", running: false, done: 4, total: 4, error: "timeout: request timed out" }).success).toBe(true);
    expect(ServerDownSchema.safeParse({ type: "detailItem", running: true, id: "map_a" }).success).toBe(true);
    expect(
      ServerDownSchema.safeParse({
        type: "detailItem",
        running: false,
        id: "map_a",
        ok: false,
        error: "lint: notes contain a stat-like number",
      }).success,
    ).toBe(true);
  });

  test("rejects invalid down messages", () => {
    expect(ServerDownSchema.safeParse({ type: "events" }).success).toBe(false);
    expect(ServerDownSchema.safeParse({ type: "resync", extra: 1 }).success).toBe(false);
    expect(ServerDownSchema.safeParse({ type: "error" }).success).toBe(false);
    expect(ServerDownSchema.safeParse({ type: "sync", after: 0 }).success).toBe(false);
    expect(ServerDownSchema.safeParse({ type: "result", cmdId: "c1" }).success).toBe(false);
    expect(ServerDownSchema.safeParse({ type: "trace", commandId: "c1", ok: false }).success).toBe(false);
  });
});

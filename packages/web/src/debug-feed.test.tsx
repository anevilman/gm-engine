import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { TraceEntry } from "@gm-engine/core";
import { Chat } from "./components/Chat.tsx";
import { buildDebugBlocks, commandPrefix, traceLines } from "./debug-feed.ts";
import type { FeedItem } from "./projection.ts";
import type { WireEvent } from "./model.ts";

const event: WireEvent = {
  seq: 3,
  source: "player",
  actor: { kind: "player", playerId: "local" },
  authority: "player",
  command: { type: "say", cmdId: "c1:s1", payload: { text: "hi" } },
  patches: [],
  inversePatches: [],
  dice: null,
};

const rejectItem: FeedItem = {
  id: "r1",
  seq: Number.MAX_SAFE_INTEGER,
  kind: "reject",
  text: "reject prone",
  source: "engine",
  authority: "engine",
};

const entries: TraceEntry[] = [
  { kind: "step", phase: "pop", step: "startActivity", depth: 1, actor: "ent_f" },
  { kind: "before", op: "forbid", outcome: "prone" },
  { kind: "reject", reason: "invariant", detail: "prone" },
];

describe("debug feed", () => {
  test("groups follow-up events and indents by step depth", () => {
    expect(commandPrefix("c1:s2")).toBe("c1");
    const lines = traceLines(entries);
    expect(lines[1]?.depth).toBe(1);
    expect(lines[1]?.reject).toBe(true);
    expect(lines[2]?.reject).toBe(true);
    const blocks = buildDebugBlocks([event], [{ commandId: "c1", source: "player", ok: false, entries }], [rejectItem]);
    expect(blocks.map((block) => block.kind)).toEqual(["events", "trace", "card"]);
  });

  test("debug on shows raw events, a trace, and the toggle; debug off keeps the summary feed", () => {
    const on = renderToString(
      <Chat
        debug
        items={[rejectItem]}
        events={[event]}
        traces={[{ commandId: "c1", source: "player", ok: false, entries }]}
        onToggleDebug={() => undefined}
        onUndo={() => undefined}
        onDecide={() => undefined}
        onCancel={() => undefined}
        paused={false}
      />,
    );
    expect(on).toContain("say");
    expect(on).toContain("before forbid prone");
    expect(on).toContain("trace-line reject");
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain("reject prone");

    const off = renderToString(
      <Chat
        items={[rejectItem]}
        events={[event]}
        traces={[{ commandId: "c1", source: "player", ok: false, entries }]}
        onToggleDebug={() => undefined}
        onUndo={() => undefined}
        onDecide={() => undefined}
        onCancel={() => undefined}
        paused={false}
      />,
    );
    expect(off).not.toContain("trace-block");
    expect(off).toContain('aria-pressed="false"');
    expect(off).toContain("reject prone");
  });
});

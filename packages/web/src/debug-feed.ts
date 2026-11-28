import type { TraceEntry } from "@gm-engine/core";
import type { FeedItem } from "./projection.ts";
import type { WireEvent } from "./model.ts";

export type TraceFrame = {
  commandId: string;
  source: string;
  ok: boolean;
  entries: TraceEntry[];
};

export type TraceLine = {
  text: string;
  depth: number;
  reject: boolean;
};

export type DebugBlock =
  | { kind: "events"; id: string; lines: string[] }
  | { kind: "trace"; id: string; commandId: string; ok: boolean; lines: TraceLine[] }
  | { kind: "card"; item: FeedItem };

/** Root command id. Follow-up events use `${cmdId}:sN` / `:cN`. */
export function commandPrefix(cmdId: string | undefined): string {
  if (!cmdId) {
    return "";
  }
  const cut = cmdId.indexOf(":");
  return cut === -1 ? cmdId : cmdId.slice(0, cut);
}

export function formatEventLine(event: WireEvent): string {
  const payload = event.command.payload;
  const body = payload && typeof payload === "object" ? JSON.stringify(payload) : String(payload ?? "");
  return `#${event.seq} ${event.command.type} ${body}`;
}

function mods(rows: { slug: string; type: string; value: number; why?: string }[]): string {
  return rows.map((row) => `${row.value >= 0 ? "+" : ""}${row.value} ${row.type} ${row.slug}${row.why ? ` ${row.why}` : ""}`).join(", ");
}

export function formatTraceEntry(entry: TraceEntry): string {
  switch (entry.kind) {
    case "step": {
      const params = entry.params ? ` ${JSON.stringify(entry.params)}` : "";
      const why = entry.why ? ` ${entry.why}` : "";
      return `step ${entry.phase} ${entry.step} depth=${entry.depth} actor=${entry.actor}${why}${params}`;
    }
    case "activity":
      return `activity ${entry.phase} ${entry.activity} ${entry.id} actor=${entry.actor}`;
    case "hook":
      return `hook ${entry.matched ? "match" : "skip"} ${entry.hook} source=${entry.source} step=${entry.step}${entry.reach ? ` reach=${entry.reach}` : ""}`;
    case "modifiers":
      return `modifiers ${entry.stat} total=${entry.total} applied=[${mods(entry.applied)}] suppressed=[${mods(entry.suppressed)}]`;
    case "before":
      return `before ${entry.op} ${entry.outcome}${entry.amount !== undefined ? ` ${entry.amount}` : ""}`;
    case "roll":
      return `roll ${entry.formula} [${entry.faces.join(",")}] = ${entry.total}${entry.dc !== undefined ? ` dc=${entry.dc}` : ""}${entry.degree ? ` ${entry.degree}` : ""}`;
    case "reaction":
      return `reaction ${entry.phase}${entry.label ? ` ${entry.label}` : ""}${entry.choice ? ` ${entry.choice}` : ""}${entry.actor ? ` actor=${entry.actor}` : ""}`;
    case "pause":
      return `pause ${entry.pause} ${entry.decisionId} ${entry.prompt}`;
    case "timing":
      return `timing ${entry.at} actor=${entry.actor}${entry.detail ? ` ${entry.detail}` : ""}`;
    case "reject":
      return `reject ${entry.reason} ${entry.detail}`;
    case "denial":
      return `denial ${entry.actor} ${entry.command} ${entry.reason} ${entry.detail}`;
    case "event":
      return `event ${entry.type} ${JSON.stringify(entry.payload)}`;
    default:
      return "trace";
  }
}

/** Indent follows the latest step depth. Rejects and forbid before-ops are marked. */
export function traceLines(entries: readonly TraceEntry[]): TraceLine[] {
  let depth = 0;
  return entries.map((entry) => {
    if (entry.kind === "step") {
      depth = entry.depth;
    }
    const reject = entry.kind === "reject" || entry.kind === "denial" || (entry.kind === "before" && entry.op === "forbid");
    return { text: formatTraceEntry(entry), depth, reject };
  });
}

/**
 * Raw events grouped by command id, then that command's trace.
 * Decision cards stay with their event. Rejection rows follow.
 */
export function buildDebugBlocks(events: readonly WireEvent[], traces: readonly TraceFrame[], feed: readonly FeedItem[]): DebugBlock[] {
  const blocks: DebugBlock[] = [];
  const pending = traces.map((frame, index) => ({ frame, index, used: false }));
  let bucket: WireEvent[] = [];
  let prefix = "";

  function flush(): void {
    if (bucket.length === 0) {
      return;
    }
    const id = prefix || `seq${bucket[0]?.seq ?? 0}`;
    const seqs = new Set(bucket.map((event) => event.seq));
    blocks.push({ kind: "events", id: `ev-${id}-${bucket[0]?.seq ?? 0}`, lines: bucket.map(formatEventLine) });
    for (const item of feed) {
      if (item.kind === "decision" && seqs.has(item.seq)) {
        blocks.push({ kind: "card", item });
      }
    }
    for (const row of pending) {
      if (!row.used && row.frame.commandId === prefix) {
        row.used = true;
        blocks.push({
          kind: "trace",
          id: `tr-${row.frame.commandId}-${row.index}`,
          commandId: row.frame.commandId,
          ok: row.frame.ok,
          lines: traceLines(row.frame.entries),
        });
      }
    }
    bucket = [];
  }

  for (const event of events) {
    const next = commandPrefix(event.command.cmdId) || `seq${event.seq}`;
    if (bucket.length > 0 && next !== prefix) {
      flush();
    }
    prefix = next;
    bucket.push(event);
  }
  flush();

  for (const row of pending) {
    if (row.used) {
      continue;
    }
    row.used = true;
    blocks.push({
      kind: "trace",
      id: `tr-${row.frame.commandId}-${row.index}`,
      commandId: row.frame.commandId,
      ok: row.frame.ok,
      lines: traceLines(row.frame.entries),
    });
  }
  for (const item of feed) {
    if (item.kind === "reject" || (item.kind === "decision" && !blocks.some((block) => block.kind === "card" && block.item.id === item.id))) {
      blocks.push({ kind: "card", item });
    }
  }
  return blocks;
}

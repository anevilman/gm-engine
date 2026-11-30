import type { TraceEntry } from "@gm-engine/core";

type Down = {
  type: string;
  events?: unknown[];
  cmdId?: string;
  result?: unknown;
  detail?: string;
  commandId?: string;
  source?: string;
  ok?: boolean;
  entries?: TraceEntry[];
  running?: boolean;
  done?: number;
  total?: number;
  error?: string;
  id?: string;
  name?: string;
  description?: string;
};

export type TraceFrame = {
  commandId: string;
  source: string;
  ok: boolean;
  entries: TraceEntry[];
};

export type SocketHandlers = {
  onEvents: (events: unknown[]) => void;
  onResync: () => void;
  onResult?: (cmdId: string, result: unknown) => void;
  onError?: (detail: string) => void;
  onTrace?: (trace: TraceFrame) => void;
  onLinking?: (status: { running: boolean; done: number; total: number; error?: string }) => void;
  onDetailItem?: (status: { running: boolean; id?: string; ok?: boolean; error?: string; name?: string; description?: string }) => void;
};

export type CampaignSocket = {
  send: (message: unknown) => void;
  close: () => void;
  lastSeq: () => number;
  setLastSeq: (seq: number) => void;
};

export function openCampaignSocket(
  campaignId: string,
  handlers: SocketHandlers,
  getAfter: () => number,
  getDebug?: () => boolean,
): CampaignSocket {
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let lastSeq = getAfter();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function connect() {
    if (closed) {
      return;
    }
    const proto = typeof location !== "undefined" && location.protocol === "https:" ? "wss" : "ws";
    const host = typeof location !== "undefined" ? location.host : "127.0.0.1";
    const ws = new WebSocket(`${proto}://${host}/api/campaigns/${encodeURIComponent(campaignId)}/ws`);
    socket = ws;
    ws.addEventListener("open", () => {
      attempt = 0;
      ws.send(JSON.stringify({ type: "sync", after: getAfter() }));
      if (getDebug) {
        ws.send(JSON.stringify({ type: "debug", enabled: getDebug() }));
      }
    });
    ws.addEventListener("message", (ev) => {
      let msg: Down;
      try {
        msg = JSON.parse(String(ev.data)) as Down;
      } catch {
        return;
      }
      if (msg.type === "resync") {
        handlers.onResync();
        return;
      }
      if (msg.type === "events" && Array.isArray(msg.events)) {
        handlers.onEvents(msg.events);
        return;
      }
      if (msg.type === "result" && msg.cmdId) {
        handlers.onResult?.(msg.cmdId, msg.result);
        return;
      }
      if (msg.type === "error" && msg.detail) {
        handlers.onError?.(msg.detail);
        return;
      }
      if (msg.type === "trace" && msg.commandId && Array.isArray(msg.entries)) {
        handlers.onTrace?.({
          commandId: msg.commandId,
          source: msg.source && msg.source.length > 0 ? msg.source : "player",
          ok: msg.ok === true,
          entries: msg.entries,
        });
        return;
      }
      if (msg.type === "linking" && typeof msg.running === "boolean" && typeof msg.done === "number" && typeof msg.total === "number") {
        handlers.onLinking?.({
          running: msg.running,
          done: msg.done,
          total: msg.total,
          ...(msg.error ? { error: msg.error } : {}),
        });
        return;
      }
      if (msg.type === "detailItem" && typeof msg.running === "boolean") {
        handlers.onDetailItem?.({
          running: msg.running,
          ...(typeof msg.id === "string" ? { id: msg.id } : {}),
          ...(typeof msg.ok === "boolean" ? { ok: msg.ok } : {}),
          ...(msg.error ? { error: msg.error } : {}),
          ...(typeof msg.name === "string" ? { name: msg.name } : {}),
          ...(typeof msg.description === "string" ? { description: msg.description } : {}),
        });
      }
    });
    ws.addEventListener("close", () => {
      if (closed) {
        return;
      }
      attempt += 1;
      const delay = Math.min(8000, 400 * 2 ** Math.min(attempt, 4));
      timer = setTimeout(connect, delay);
    });
  }

  connect();
  return {
    send: (message) => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(message));
      }
    },
    close: () => {
      closed = true;
      if (timer) {
        clearTimeout(timer);
      }
      socket?.close();
    },
    lastSeq: () => lastSeq,
    setLastSeq: (seq) => {
      lastSeq = seq;
    },
  };
}

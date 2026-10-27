import type { ServerWebSocket } from "bun";

export type WsData = { campaignId: string };

export function createHub() {
  const rooms = new Map<string, Set<ServerWebSocket<WsData>>>();
  return {
    add(ws: ServerWebSocket<WsData>) {
      let room = rooms.get(ws.data.campaignId);
      if (!room) {
        room = new Set();
        rooms.set(ws.data.campaignId, room);
      }
      room.add(ws);
    },
    remove(ws: ServerWebSocket<WsData>) {
      rooms.get(ws.data.campaignId)?.delete(ws);
    },
    publish(campaignId: string, message: unknown) {
      const text = JSON.stringify(message);
      const room = rooms.get(campaignId);
      if (!room) {
        return;
      }
      for (const ws of room) {
        ws.send(text);
      }
    },
  };
}

export type Hub = ReturnType<typeof createHub>;

import type { ServerWebSocket } from "bun";

export type WsData = { campaignId: string; debug?: boolean };

export function createHub() {
  const rooms = new Map<string, Set<ServerWebSocket<WsData>>>();
  function roomOf(campaignId: string): Set<ServerWebSocket<WsData>> | undefined {
    return rooms.get(campaignId);
  }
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
      const room = roomOf(campaignId);
      if (!room) {
        return;
      }
      for (const ws of room) {
        ws.send(text);
      }
    },
    anyDebug(campaignId: string): boolean {
      const room = roomOf(campaignId);
      if (!room) {
        return false;
      }
      for (const ws of room) {
        if (ws.data.debug === true) {
          return true;
        }
      }
      return false;
    },
    publishDebug(campaignId: string, message: unknown) {
      const text = JSON.stringify(message);
      const room = roomOf(campaignId);
      if (!room) {
        return;
      }
      for (const ws of room) {
        if (ws.data.debug === true) {
          ws.send(text);
        }
      }
    },
  };
}

export type Hub = ReturnType<typeof createHub>;

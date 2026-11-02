import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ACTIVITY_KINDS, effective, isCreature, parseEnvelope, parseSlash, STANDARD_STATS } from "@gm-engine/core";
import type { ServerWebSocket } from "bun";
import { createHub, type WsData } from "./hub.ts";
import { renderHomepage } from "./html.ts";
import { CampaignRegistry } from "./registry.ts";

const CreateCampaignBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
  })
  .strict();

const SlashBody = z
  .object({
    text: z.string().min(1).max(4000),
    playerId: z.string().min(1).max(80).optional(),
  })
  .strict();

export type HandlerOpts = {
  dataDir: string;
  version: string;
  homepageHtml: string;
  noticeText: string;
};

export type UpgradeServer = {
  upgrade(req: Request, options?: { data?: WsData }): boolean;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function campaignTail(pathname: string): { id: string; tail: string } | "invalid" | null {
  const prefix = "/api/campaigns/";
  if (!pathname.startsWith(prefix)) {
    return null;
  }
  const rest = pathname.slice(prefix.length);
  const slash = rest.indexOf("/");
  const id = slash === -1 ? rest : rest.slice(0, slash);
  const tail = slash === -1 ? "" : rest.slice(slash);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    return "invalid";
  }
  return { id, tail };
}

async function readOptionalObject(req: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const text = await req.text();
  if (text.trim().length === 0) {
    return { ok: true, value: {} };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: json({ ok: false, error: "invalid json" }, 400) };
  }
}

export function createApp(opts: HandlerOpts) {
  const campaignsRoot = join(opts.dataDir, "campaigns");
  mkdirSync(campaignsRoot, { recursive: true });
  const registry = new CampaignRegistry(campaignsRoot);
  const hub = createHub();
  const homepage = () => renderHomepage(opts.homepageHtml, opts.noticeText);

  const fetch = async (req: Request, server: UpgradeServer): Promise<Response | undefined> => {
    const url = new URL(req.url);
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/debug")) {
      return new Response(homepage(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (req.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, version: opts.version, dataDir: opts.dataDir });
    }
    if (req.method === "GET" && url.pathname === "/api/campaigns") {
      return json({ campaigns: registry.list() });
    }
    if (req.method === "GET" && url.pathname === "/api/activities") {
      return json({ kinds: [...ACTIVITY_KINDS] });
    }
    if (req.method === "POST" && url.pathname === "/api/campaigns") {
      const body = await readOptionalObject(req);
      if (!body.ok) {
        return body.response;
      }
      const parsed = CreateCampaignBody.safeParse(body.value);
      if (!parsed.success) {
        return json({ ok: false, error: "invalid body" }, 400);
      }
      const created = registry.create(parsed.data.name ?? "Untitled");
      return json({ id: created.id, path: created.path }, 201);
    }

    const route = campaignTail(url.pathname);
    if (route === "invalid") {
      return json({ ok: false, error: "invalid campaign id" }, 400);
    }
    if (!route) {
      return new Response("Not Found", { status: 404 });
    }

    if (req.method === "GET" && route.tail === "/ws") {
      if (!registry.get(route.id)) {
        return json({ ok: false, error: "not found" }, 404);
      }
      const upgraded = server.upgrade(req, { data: { campaignId: route.id } });
      if (!upgraded) {
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      return undefined;
    }

    const store = registry.get(route.id);
    if (!store) {
      return json({ ok: false, error: "not found" }, 404);
    }

    if (req.method === "GET" && route.tail === "/state") {
      return json(store.getState());
    }
    if (req.method === "GET" && route.tail === "/events") {
      const raw = url.searchParams.get("after") ?? "0";
      if (!/^\d+$/.test(raw)) {
        return json({ ok: false, error: "after must be a non-negative integer" }, 400);
      }
      return json({ events: store.eventsAfter(Number(raw)) });
    }
    if (req.method === "POST" && route.tail === "/branch") {
      const created = registry.branch(route.id);
      if (!created) {
        return json({ ok: false, error: "not found" }, 404);
      }
      return json({ id: created.id, path: created.path }, 201);
    }
    if (req.method === "GET" && route.tail.startsWith("/effective/")) {
      const entityId = decodeURIComponent(route.tail.slice("/effective/".length));
      if (!entityId) {
        return json({ ok: false, error: "missing entity id" }, 400);
      }
      const world = store.getState();
      const entity = world.entities[entityId];
      if (!entity) {
        return json({ ok: false, error: "not found" }, 404);
      }
      const stats: string[] = [...STANDARD_STATS];
      if (isCreature(entity)) {
        for (const name of Object.keys(entity.fields.skills).sort()) {
          stats.push(`skill:${name}`);
        }
        for (const strike of entity.fields.strikes) {
          stats.push(`attack:${strike.id}`);
        }
        for (const stat of ["perception", "fortitude", "reflex", "will"]) {
          stats.push(`dc:${stat}`);
        }
        if (entity.fields.spellcasting) {
          stats.push("spell-attack", "dc:spell");
        }
      }
      const breakdowns = Object.fromEntries(stats.map((stat) => [stat, effective(world, entityId, stat)]));
      return json({ entityId, stats: breakdowns });
    }
    if (req.method === "POST" && route.tail === "/slash") {
      const body = await readOptionalObject(req);
      if (!body.ok) {
        return body.response;
      }
      const parsedBody = SlashBody.safeParse(body.value);
      if (!parsedBody.success) {
        return json({ ok: false, reason: "schema", detail: "invalid body" }, 400);
      }
      const parsed = parseSlash(store.getState(), parsedBody.data.text);
      if (!parsed.ok) {
        return json({ ok: false, reason: "schema", detail: parsed.detail }, 400);
      }
      const cmdId = `s${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
      const envelope = {
        cmdId,
        source: "player" as const,
        actor: { kind: "player" as const, playerId: parsedBody.data.playerId ?? "local" },
        visibility: "all" as const,
        command: parsed.command,
      };
      const result = store.apply(envelope);
      if (result.ok && result.resync) {
        hub.publish(route.id, { type: "resync" });
      } else if (result.ok) {
        hub.publish(route.id, { type: "events", events: result.events });
      }
      return json(result, result.ok ? 200 : 400);
    }
    if (req.method === "POST" && route.tail === "/commands") {
      const body = await readOptionalObject(req);
      if (!body.ok) {
        return body.response;
      }
      const parsed = parseEnvelope(body.value);
      if (!parsed.ok) {
        return json({ ok: false, reason: "schema", detail: parsed.detail }, 400);
      }
      if (parsed.envelope.source !== "player") {
        return json({ ok: false, reason: "schema", detail: "only player commands are accepted" }, 403);
      }
      const result = store.apply(parsed.envelope);
      if (result.ok && result.resync) {
        hub.publish(route.id, { type: "resync" });
      } else if (result.ok) {
        hub.publish(route.id, { type: "events", events: result.events });
      }
      return json(result, result.ok ? 200 : 400);
    }
    return new Response("Not Found", { status: 404 });
  };

  const websocket = {
    open(ws: ServerWebSocket<WsData>) {
      hub.add(ws);
    },
    message(ws: ServerWebSocket<WsData>, raw: string | Buffer) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(typeof raw === "string" ? raw : raw.toString()) as unknown;
      } catch {
        ws.send(JSON.stringify({ type: "resync" }));
        return;
      }
      if (!parsed || typeof parsed !== "object" || !("type" in parsed) || parsed.type !== "sync") {
        return;
      }
      const afterRaw = "after" in parsed ? parsed.after : 0;
      const after = typeof afterRaw === "number" && Number.isInteger(afterRaw) && afterRaw >= 0 ? afterRaw : 0;
      const store = registry.get(ws.data.campaignId);
      if (!store) {
        ws.send(JSON.stringify({ type: "resync" }));
        return;
      }
      ws.send(JSON.stringify({ type: "events", events: store.eventsAfter(after) }));
    },
    close(ws: ServerWebSocket<WsData>) {
      hub.remove(ws);
    },
  };

  return {
    fetch,
    websocket,
    close: () => {
      registry.close();
    },
  };
}

export function createHandler(opts: HandlerOpts): (req: Request) => Promise<Response> {
  const app = createApp(opts);
  return async (req) => {
    const res = await app.fetch(req, {
      upgrade() {
        return false;
      },
    });
    return res ?? new Response("WebSocket upgrade failed", { status: 400 });
  };
}

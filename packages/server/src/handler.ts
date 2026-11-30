import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { runDetailItem, runLinkingPass, type DetailItemStatus, type ModelPort } from "@gm-engine/ai";
import {
  ACTIVITY_KINDS,
  effective,
  generatorSummary,
  isCreature,
  createEngineTrace,
  legalCommands,
  listWorldGenerators,
  parseClientUp,
  parseEnvelope,
  parseSlash,
  STANDARD_STATS,
} from "@gm-engine/core";
import type { Command } from "@gm-engine/core";
import type { ServerWebSocket } from "bun";
import { createHub, type WsData } from "./hub.ts";
import cellarJpgPath from "../../web/assets/placeholder-battlemap-cellar.jpg" with { type: "file" };
import icon192Path from "../../web/assets/icons/icon-192.png" with { type: "file" };
import icon512Path from "../../web/assets/icons/icon-512.png" with { type: "file" };
import iconMaskablePath from "../../web/assets/icons/icon-maskable-512.png" with { type: "file" };
import manifestText from "../../web/manifest.webmanifest" with { type: "text" };
import { importedText, renderHomepage } from "./html.ts";
import { isOriginAllowed, type OriginPolicy } from "./origin.ts";
import { CampaignRegistry } from "./registry.ts";
import { UnsupportedSchemaError, type CampaignStore } from "@gm-engine/store";
import { SERVICE_WORKER_SOURCE } from "../../web/src/sw-routing.ts";
import { shippedGeneratorCatalog } from "./shipped-generators.ts";

const BUNDLED_ASSETS: Record<string, { path: string; type: string }> = {
  "/assets/placeholder-battlemap-cellar.jpg": { path: cellarJpgPath, type: "image/jpeg" },
  "/icons/icon-192.png": { path: icon192Path, type: "image/png" },
  "/icons/icon-512.png": { path: icon512Path, type: "image/png" },
  "/icons/icon-maskable-512.png": { path: iconMaskablePath, type: "image/png" },
};

const bundledBodies = new Map<string, ArrayBuffer>();

async function bundledAssetResponse(pathname: string): Promise<Response | undefined> {
  const asset = BUNDLED_ASSETS[pathname];
  if (!asset) {
    return undefined;
  }
  let body = bundledBodies.get(pathname);
  if (!body) {
    body = await Bun.file(asset.path).arrayBuffer();
    bundledBodies.set(pathname, body);
  }
  return new Response(body, {
    headers: {
      "content-type": asset.type,
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}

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

const LegalQuery = z
  .object({
    actor: z.string().min(1).max(80),
  })
  .strict();

/** The local console is the GM. A client-supplied actor is never kept. */
const GM_ACTOR = { kind: "gm" as const };

function withGmActor(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  return { ...(value as Record<string, unknown>), actor: GM_ACTOR };
}

export type HandlerOpts = {
  dataDir: string;
  version: string;
  homepageHtml: string;
  debugHtml: string;
  noticeText: string;
  allowAnyOrigin?: boolean;
  allowedOrigins?: readonly string[];
  /** Live linking calls. Tests inject a fake. Omitted means a port that fails closed and does not fetch. */
  modelPort?: ModelPort;
};

type PassStatus = { running: boolean; done: number; total: number; error?: string };

type DetailLive = {
  running: boolean;
  id?: string;
  ok?: boolean;
  error?: string;
  name?: string;
  description?: string;
};

const CLOSED_PORT: ModelPort = {
  async complete() {
    return { ok: false, code: "transport", detail: "no model port", attempt: 1 };
  },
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
  const generators = shippedGeneratorCatalog();
  const originPolicy: OriginPolicy = {
    allowAnyOrigin: opts.allowAnyOrigin ?? true,
    allowedOrigins: opts.allowedOrigins ?? [],
  };
  const debugPage = () => renderHomepage(opts.debugHtml, opts.noticeText);
  const manifestBody = importedText(manifestText);
  const linking = new Map<string, PassStatus>();
  const detailing = new Map<string, DetailLive>();
  const modelPort = opts.modelPort ?? CLOSED_PORT;

  function openStore(id: string): CampaignStore | Response {
    try {
      const store = registry.get(id);
      if (!store) {
        return json({ ok: false, error: "not found" }, 404);
      }
      return store;
    } catch (error) {
      if (error instanceof UnsupportedSchemaError) {
        return json(
          { ok: false, reason: "unsupportedSchema", found: error.found, supported: error.supported },
          409,
        );
      }
      throw error;
    }
  }

  const fetch = async (req: Request, server: UpgradeServer): Promise<Response | undefined> => {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") {
      return new Response(opts.homepageHtml, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (req.method === "GET" && url.pathname === "/debug") {
      return new Response(debugPage(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (req.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, version: opts.version, dataDir: opts.dataDir });
    }
    if (req.method === "GET" && url.pathname === "/manifest.webmanifest") {
      return new Response(manifestBody, {
        headers: {
          "content-type": "application/manifest+json; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    }
    if (req.method === "GET" && url.pathname === "/sw.js") {
      return new Response(SERVICE_WORKER_SOURCE, {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-cache",
          "service-worker-allowed": "/",
        },
      });
    }
    if (req.method === "GET") {
      const asset = await bundledAssetResponse(url.pathname);
      if (asset) {
        return asset;
      }
    }
    if (req.method === "GET" && url.pathname === "/api/notice") {
      return json({ text: opts.noticeText });
    }
    if (req.method === "GET" && url.pathname === "/api/campaigns") {
      return json({ campaigns: registry.list() });
    }
    if (req.method === "GET" && url.pathname === "/api/activities") {
      return json({ kinds: [...ACTIVITY_KINDS] });
    }
    if (req.method === "GET" && url.pathname === "/api/world-generators") {
      return json({ generators: listWorldGenerators(generators) });
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/generators/")) {
      const id = decodeURIComponent(url.pathname.slice("/api/generators/".length));
      if (!/^[A-Za-z0-9.-]+$/.test(id)) {
        return json({ ok: false, error: "not found" }, 404);
      }
      const summary = generatorSummary(generators, id);
      if (!summary) {
        return json({ ok: false, error: "not found" }, 404);
      }
      return json(summary);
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
      const opened = openStore(route.id);
      if (opened instanceof Response) {
        return opened;
      }
      if (!isOriginAllowed(req, originPolicy)) {
        return json({ ok: false, error: "origin not allowed" }, 403);
      }
      const upgraded = server.upgrade(req, { data: { campaignId: route.id, debug: false } });
      if (!upgraded) {
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      return undefined;
    }

    const opened = openStore(route.id);
    if (opened instanceof Response) {
      return opened;
    }
    const store = opened;

    if (req.method === "GET" && route.tail === "/state") {
      return json(store.getState());
    }
    if (req.method === "GET" && route.tail === "/linking") {
      const status = linking.get(route.id) ?? { running: false, done: 0, total: 0 };
      return json(status);
    }
    if (req.method === "GET" && route.tail === "/detail-item") {
      const status = detailing.get(route.id) ?? { running: false };
      return json(status);
    }
    if (req.method === "GET" && route.tail === "/legal") {
      const parsed = LegalQuery.safeParse({ actor: url.searchParams.get("actor") ?? "" });
      if (!parsed.success) {
        return json({ ok: false, error: "actor query is required" }, 400);
      }
      return json({ actor: parsed.data.actor, commands: legalCommands(store.getState(), parsed.data.actor) });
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
        actor: GM_ACTOR,
        visibility: "all" as const,
        command: parsed.command,
      };
      if (parsed.command.kind === "linkWorld" && !claimLink(route.id)) {
        return json({ ok: false, reason: "invariant", detail: "linking already running" }, 409);
      }
      if (parsed.command.kind === "detailItem" && !claimDetail(route.id, parsed.command.id)) {
        return json({ ok: false, reason: "invariant", detail: "detail already running" }, 409);
      }
      const applied = applyLive(route.id, store, envelope);
      publishCommand(route.id, applied);
      if (parsed.command.kind === "linkWorld") {
        beginLink(route.id, store, applied);
      }
      if (parsed.command.kind === "detailItem") {
        beginDetail(route.id, store, applied, parsed.command.id);
      }
      return json(applied.result, applied.result.ok ? 200 : 400);
    }
    if (req.method === "POST" && route.tail === "/commands") {
      const body = await readOptionalObject(req);
      if (!body.ok) {
        return body.response;
      }
      if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
        return json({ ok: false, reason: "schema", detail: "invalid body" }, 400);
      }
      if ((body.value as { source?: unknown }).source !== "player") {
        return json({ ok: false, reason: "schema", detail: "only player commands are accepted" }, 403);
      }
      const parsed = parseEnvelope(withGmActor(body.value));
      if (!parsed.ok) {
        return json({ ok: false, reason: "schema", detail: parsed.detail }, 400);
      }
      if (parsed.envelope.command.kind === "linkWorld" && !claimLink(route.id)) {
        return json({ ok: false, reason: "invariant", detail: "linking already running" }, 409);
      }
      if (parsed.envelope.command.kind === "detailItem" && !claimDetail(route.id, parsed.envelope.command.id)) {
        return json({ ok: false, reason: "invariant", detail: "detail already running" }, 409);
      }
      const applied = applyLive(route.id, store, parsed.envelope);
      publishCommand(route.id, applied);
      if (parsed.envelope.command.kind === "linkWorld") {
        beginLink(route.id, store, applied);
      }
      if (parsed.envelope.command.kind === "detailItem") {
        beginDetail(route.id, store, applied, parsed.envelope.command.id);
      }
      return json(applied.result, applied.result.ok ? 200 : 400);
    }
    return new Response("Not Found", { status: 404 });
  };

  function applyLive(campaignId: string, store: CampaignStore, input: unknown): { result: ReturnType<CampaignStore["apply"]>; trace?: Record<string, unknown> } {
    const debugOn = hub.anyDebug(campaignId);
    const collector = debugOn ? createEngineTrace() : undefined;
    const exec = collector ? { generators, trace: collector.trace } : { generators };
    const result = store.apply(input, exec);
    if (!collector || !input || typeof input !== "object") {
      return { result };
    }
    const meta = input as { cmdId?: unknown; source?: unknown };
    if (typeof meta.cmdId !== "string" || meta.cmdId.length === 0) {
      return { result };
    }
    return {
      result,
      trace: {
        type: "trace",
        commandId: meta.cmdId,
        source: typeof meta.source === "string" && meta.source.length > 0 ? meta.source : "player",
        ok: result.ok,
        entries: collector.entries,
      },
    };
  }

  function publishCommand(campaignId: string, applied: { result: ReturnType<CampaignStore["apply"]>; trace?: Record<string, unknown> }) {
    if (applied.result.ok && applied.result.resync) {
      hub.publish(campaignId, { type: "resync" });
    } else if (applied.result.ok) {
      hub.publish(campaignId, { type: "events", events: applied.result.events });
    } else if (applied.result.denial) {
      hub.publish(campaignId, { type: "events", events: [applied.result.denial] });
    }
    if (applied.trace) {
      hub.publishDebug(campaignId, applied.trace);
    }
  }

  function linkWire(status: PassStatus) {
    return {
      type: "linking" as const,
      running: status.running,
      done: status.done,
      total: status.total,
      ...(status.error ? { error: status.error } : {}),
    };
  }

  function detailWire(status: DetailLive) {
    return {
      type: "detailItem" as const,
      running: status.running,
      ...(status.id ? { id: status.id } : {}),
      ...(status.ok !== undefined ? { ok: status.ok } : {}),
      ...(status.error ? { error: status.error } : {}),
      ...(status.name ? { name: status.name } : {}),
      ...(status.description ? { description: status.description } : {}),
    };
  }

  function publishLinking(campaignId: string) {
    const status = linking.get(campaignId) ?? { running: false, done: 0, total: 0 };
    hub.publish(campaignId, linkWire(status));
  }

  function claimLink(campaignId: string): boolean {
    if (linking.get(campaignId)?.running) {
      return false;
    }
    linking.set(campaignId, { running: true, done: 0, total: 0 });
    publishLinking(campaignId);
    return true;
  }

  function stopLink(campaignId: string, error: string) {
    const current = linking.get(campaignId) ?? { running: false, done: 0, total: 0 };
    linking.set(campaignId, { running: false, done: current.done, total: current.total, error });
    publishLinking(campaignId);
  }

  function publishDetailing(campaignId: string) {
    const status = detailing.get(campaignId) ?? { running: false };
    hub.publish(campaignId, detailWire(status));
  }

  function claimDetail(campaignId: string, id: string): boolean {
    if (detailing.get(campaignId)?.running) {
      return false;
    }
    detailing.set(campaignId, { running: true, id });
    publishDetailing(campaignId);
    return true;
  }

  function stopDetail(campaignId: string, error: string) {
    const current = detailing.get(campaignId) ?? { running: false };
    detailing.set(campaignId, {
      running: false,
      ...(current.id ? { id: current.id } : {}),
      ok: false,
      error,
    });
    publishDetailing(campaignId);
  }

  function storeDetail(campaignId: string, status: DetailItemStatus) {
    detailing.set(campaignId, {
      running: status.running,
      id: status.id,
      ...(status.ok !== undefined ? { ok: status.ok } : {}),
      ...(status.error ? { error: status.error } : {}),
      ...(status.name ? { name: status.name } : {}),
      ...(status.description ? { description: status.description } : {}),
    });
    publishDetailing(campaignId);
  }

  function beginDetail(campaignId: string, store: CampaignStore, applied: { result: ReturnType<CampaignStore["apply"]> }, id: string) {
    if (!applied.result.ok) {
      stopDetail(campaignId, applied.result.detail);
      return;
    }
    const seq = applied.result.events[0]?.seq;
    if (typeof seq !== "number") {
      stopDetail(campaignId, "detailItem logged no event");
      return;
    }
    void runDetailJob(campaignId, store, seq, id);
  }

  async function runDetailJob(campaignId: string, store: CampaignStore, causedBy: number, id: string) {
    try {
      await runDetailItem({
        state: store.getState(),
        id,
        port: modelPort,
        apply: (command: Command) => applyEngine(campaignId, store, causedBy, command, "d"),
        onProgress: (progress) => {
          storeDetail(campaignId, progress);
        },
      });
    } catch (error) {
      stopDetail(campaignId, error instanceof Error ? error.message : "detail failed");
    }
  }

  function beginLink(campaignId: string, store: CampaignStore, applied: { result: ReturnType<CampaignStore["apply"]> }) {
    if (!applied.result.ok) {
      stopLink(campaignId, applied.result.detail);
      return;
    }
    const seq = applied.result.events[0]?.seq;
    if (typeof seq !== "number") {
      stopLink(campaignId, "linkWorld logged no event");
      return;
    }
    void runLinkJob(campaignId, store, seq);
  }

  async function runLinkJob(campaignId: string, store: CampaignStore, causedBy: number) {
    try {
      await runLinkingPass({
        state: store.getState(),
        port: modelPort,
        apply: (command: Command) => applyEngine(campaignId, store, causedBy, command, "l"),
        onProgress: (progress) => {
          linking.set(campaignId, progress);
          publishLinking(campaignId);
        },
      });
    } catch (error) {
      stopLink(campaignId, error instanceof Error ? error.message : "linking failed");
    }
  }

  function applyEngine(
    campaignId: string,
    store: CampaignStore,
    causedBy: number,
    command: Command,
    prefix: string,
  ): { ok: true; state: ReturnType<CampaignStore["getState"]> } | { ok: false; detail: string } {
    const cmdId = `${prefix}${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const applied = applyLive(campaignId, store, {
      cmdId,
      source: "engine",
      actor: { kind: "engine" },
      visibility: "gm",
      causedBy,
      command,
    });
    publishCommand(campaignId, applied);
    if (!applied.result.ok) {
      return { ok: false, detail: applied.result.detail };
    }
    return { ok: true, state: store.getState() };
  }

  const websocket = {
    open(ws: ServerWebSocket<WsData>) {
      hub.add(ws);
    },
    message(ws: ServerWebSocket<WsData>, raw: string | Buffer) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(typeof raw === "string" ? raw : raw.toString()) as unknown;
      } catch {
        ws.send(JSON.stringify({ type: "error", detail: "invalid json" }));
        return;
      }
      const up = parseClientUp(parsed);
      if (!up.ok) {
        ws.send(JSON.stringify({ type: "error", detail: up.detail }));
        return;
      }
      let store: CampaignStore | undefined;
      try {
        store = registry.get(ws.data.campaignId);
      } catch (error) {
        if (error instanceof UnsupportedSchemaError) {
          ws.send(JSON.stringify({ type: "error", reason: "unsupportedSchema", found: error.found, supported: error.supported }));
          return;
        }
        throw error;
      }
      if (!store) {
        ws.send(JSON.stringify({ type: "resync" }));
        return;
      }
      if (up.message.type === "debug") {
        ws.data.debug = up.message.enabled;
        return;
      }
      if (up.message.type === "sync") {
        const version = store.getState().version;
        if (up.message.after > version) {
          ws.send(JSON.stringify({ type: "resync" }));
          return;
        }
        ws.send(JSON.stringify({ type: "events", events: store.eventsAfter(up.message.after) }));
        return;
      }
      const envelope = { ...up.message.envelope, actor: GM_ACTOR };
      if (envelope.source !== "player") {
        ws.send(
          JSON.stringify({
            type: "result",
            cmdId: envelope.cmdId,
            result: { ok: false, reason: "schema", detail: "only player commands are accepted" },
          }),
        );
        return;
      }
      if (envelope.command.kind === "linkWorld" && !claimLink(ws.data.campaignId)) {
        ws.send(
          JSON.stringify({
            type: "result",
            cmdId: envelope.cmdId,
            result: { ok: false, reason: "invariant", detail: "linking already running" },
          }),
        );
        return;
      }
      if (envelope.command.kind === "detailItem" && !claimDetail(ws.data.campaignId, envelope.command.id)) {
        ws.send(
          JSON.stringify({
            type: "result",
            cmdId: envelope.cmdId,
            result: { ok: false, reason: "invariant", detail: "detail already running" },
          }),
        );
        return;
      }
      const applied = applyLive(ws.data.campaignId, store, envelope);
      const result = applied.result;
      ws.send(JSON.stringify({ type: "result", cmdId: envelope.cmdId, result }));
      publishCommand(ws.data.campaignId, applied);
      if (envelope.command.kind === "linkWorld") {
        beginLink(ws.data.campaignId, store, applied);
      }
      if (envelope.command.kind === "detailItem") {
        beginDetail(ws.data.campaignId, store, applied, envelope.command.id);
      }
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

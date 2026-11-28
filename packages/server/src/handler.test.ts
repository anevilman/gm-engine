import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, createHandler } from "./handler.ts";
import { renderHomepage } from "./html.ts";

const notice = "NOTICE LINE FOR TEST";
const homepage = '<!doctype html><html><body><div id="root"></div><script type="module" src="./src/main.tsx"></script></body></html>';
const debugHtml = "<html><body><pre>{{NOTICE}}</pre></body></html>";

function handlerFor(tmp: string) {
  return createHandler({
    dataDir: tmp,
    version: "0.0.0",
    homepageHtml: homepage,
    debugHtml,
    noticeText: notice,
  });
}

describe("http handler", () => {
  test("GET /api/activities lists kinds", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/api/activities"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { kinds: string[] };
    expect(body.kinds).toContain("strike");
    expect(body.kinds).toContain("start-turn");
    expect(body.kinds).not.toContain("test-venom-bolt");
  });

  test("GET /health", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/health"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string; dataDir: string };
    expect(body.ok).toBe(true);
    expect(body.version).toBe("0.0.0");
    expect(body.dataDir).toBe(tmp);
  });

  test("GET / serves the UI shell", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="root"');
    expect(html).toContain("<script");
    expect(html).not.toContain(notice);
  });

  test("GET /debug embeds NOTICE in the Legal section", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/debug"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(notice);
    expect(html).toBe(renderHomepage(debugHtml, notice));
  });

  test("GET /api/notice returns NOTICE text", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/api/notice"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string };
    expect(body.text).toBe(notice);
  });

  test("world generator routes and createWorld use the shipped catalog", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const handler = handlerFor(tmp);
    const list = await handler(new Request("http://127.0.0.1/api/world-generators"));
    expect(list.status).toBe(200);
    const listed = (await list.json()) as { generators: { id: string; label: string; license: string }[] };
    const ids = listed.generators.map((row) => row.id);
    expect(ids).toContain("world.classic-fantasy");
    expect(ids).not.toContain("site.ruin");
    expect(ids).not.toContain("region.province");
    const one = await handler(new Request("http://127.0.0.1/api/generators/world.classic-fantasy"));
    expect(one.status).toBe(200);
    expect(await one.json()).toEqual({ id: "world.classic-fantasy", label: "Classic fantasy", license: "own" });
    const missing = await handler(new Request("http://127.0.0.1/api/generators/no.such"));
    expect(missing.status).toBe(404);
    const createdRes = await handler(
      new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "Lands" }) }),
    );
    const created = (await createdRes.json()) as { id: string };
    const rolled = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${created.id}/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cmdId: "w1",
          source: "player",
          visibility: "all",
          command: { kind: "createWorld", generatorId: "world.classic-fantasy", seed: "north" },
        }),
      }),
    );
    expect(rolled.status).toBe(200);
    const body = (await rolled.json()) as { ok: boolean; detail?: string; state?: { worldMapId: string } };
    expect(body.ok).toBe(true);
    expect(body.detail ?? "").not.toContain("no generator catalog");
    expect(body.state?.worldMapId).not.toBe("world");
  });

  test("POST /api/campaigns creates sqlite", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(
      new Request("http://127.0.0.1/api/campaigns", { method: "POST" }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; path: string };
    expect(body.id.length).toBeGreaterThan(0);
    expect(existsSync(body.path)).toBe(true);
    expect(body.path.endsWith("campaign.sqlite")).toBe(true);
  });

  test("GET /assets/placeholder-battlemap-cellar.jpg serves the bundled map art", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const res = await handlerFor(tmp)(new Request("http://127.0.0.1/assets/placeholder-battlemap-cellar.jpg"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });

  test("GET /manifest.webmanifest and /sw.js and icons", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const handle = handlerFor(tmp);

    const manifest = await handle(new Request("http://127.0.0.1/manifest.webmanifest"));
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json; charset=utf-8");
    const body = (await manifest.json()) as { name: string; display: string; icons: { src: string }[] };
    expect(body.name).toBe("gm-engine");
    expect(body.display).toBe("standalone");
    expect(body.icons.some((icon) => icon.src === "/icons/icon-192.png")).toBe(true);
    expect(body.icons.some((icon) => icon.src === "/icons/icon-512.png")).toBe(true);

    const sw = await handle(new Request("http://127.0.0.1/sw.js"));
    expect(sw.status).toBe(200);
    expect(sw.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    const source = await sw.text();
    expect(source).toContain('path.startsWith("/api/")');
    expect(source).toContain("network-first");

    const icon = await handle(new Request("http://127.0.0.1/icons/icon-192.png"));
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/png");
    const png = new Uint8Array(await icon.arrayBuffer());
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50);
    expect(png[2]).toBe(0x4e);
    expect(png[3]).toBe(0x47);
  });

  test("WebSocket upgrade rejects a foreign Origin when not on loopback policy", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-handler-"));
    const app = createApp({
      dataDir: tmp,
      version: "0.0.0",
      homepageHtml: homepage,
      debugHtml,
      noticeText: notice,
      allowAnyOrigin: false,
      allowedOrigins: [],
    });
    const created = await app.fetch(
      new Request("http://127.0.0.1/api/campaigns", { method: "POST" }),
      { upgrade() { return false; } },
    );
    expect(created?.status).toBe(201);
    const { id } = (await created!.json()) as { id: string };
    const res = await app.fetch(
      new Request(`http://192.168.1.5:7777/api/campaigns/${id}/ws`, {
        headers: { origin: "https://evil.example", host: "192.168.1.5:7777" },
      }),
      { upgrade() { return true; } },
    );
    expect(res?.status).toBe(403);
  });
});

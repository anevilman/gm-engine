import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHandler } from "./handler.ts";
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
});

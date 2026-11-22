import { describe, expect, test } from "bun:test";
import { fetchPolicy, SERVICE_WORKER_SOURCE } from "./sw-routing.ts";

const origin = "https://example.ts.net:10000";

function req(path: string, extra: Partial<{ method: string; mode: string; destination: string; origin: string }> = {}) {
  const urlOrigin = extra.origin ?? origin;
  return {
    url: `${urlOrigin}${path}`,
    method: extra.method ?? "GET",
    mode: extra.mode,
    destination: extra.destination,
  };
}

describe("service worker fetchPolicy", () => {
  test("does not intercept /api", () => {
    expect(fetchPolicy(req("/api/campaigns"), origin)).toBe("bypass");
    expect(fetchPolicy(req("/api/campaigns/abc/state"), origin)).toBe("bypass");
    expect(fetchPolicy(req("/api/campaigns/abc/ws"), origin)).toBe("bypass");
    expect(fetchPolicy(req("/api/notice"), origin)).toBe("bypass");
  });

  test("does not intercept health, the worker itself, or non-GET", () => {
    expect(fetchPolicy(req("/health"), origin)).toBe("bypass");
    expect(fetchPolicy(req("/sw.js"), origin)).toBe("bypass");
    expect(fetchPolicy(req("/api/campaigns", { method: "POST" }), origin)).toBe("bypass");
    expect(fetchPolicy(req("/", { method: "POST" }), origin)).toBe("bypass");
  });

  test("does not intercept other origins or websocket URLs", () => {
    expect(fetchPolicy(req("/", { origin: "https://evil.example" }), origin)).toBe("bypass");
    expect(fetchPolicy({ url: "wss://example.ts.net:10000/api/campaigns/x/ws", method: "GET" }, origin)).toBe("bypass");
  });

  test("uses network-first for HTML, navigations, and the manifest", () => {
    expect(fetchPolicy(req("/"), origin)).toBe("network-first");
    expect(fetchPolicy(req("/debug"), origin)).toBe("network-first");
    expect(fetchPolicy(req("/manifest.webmanifest"), origin)).toBe("network-first");
    expect(fetchPolicy(req("/anything", { mode: "navigate" }), origin)).toBe("network-first");
    expect(fetchPolicy(req("/anything", { destination: "document" }), origin)).toBe("network-first");
  });

  test("cache-on-fetch for same-origin static assets", () => {
    expect(fetchPolicy(req("/assets/placeholder-battlemap-cellar.jpg"), origin)).toBe("cache-first");
    expect(fetchPolicy(req("/icons/icon-192.png"), origin)).toBe("cache-first");
    expect(fetchPolicy(req("/chunk-abc123.js"), origin)).toBe("cache-first");
    expect(fetchPolicy(req("/styles-def456.css"), origin)).toBe("cache-first");
  });
});

describe("SERVICE_WORKER_SOURCE", () => {
  test("matches the critical routing rules", () => {
    expect(SERVICE_WORKER_SOURCE).toContain('path.startsWith("/api/")');
    expect(SERVICE_WORKER_SOURCE).toContain('path === "/sw.js"');
    expect(SERVICE_WORKER_SOURCE).toContain('path === "/health"');
    expect(SERVICE_WORKER_SOURCE).toContain('url.protocol === "ws:"');
    expect(SERVICE_WORKER_SOURCE).toContain("network-first");
  });
});

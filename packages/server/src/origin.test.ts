import { describe, expect, test } from "bun:test";
import { isOriginAllowed, requestOrigin } from "./origin.ts";

const tailnet = "https://np-48875-s10.tail7a2485.ts.net:10000";

describe("requestOrigin", () => {
  test("uses Host and X-Forwarded-Proto when present", () => {
    const req = new Request("http://127.0.0.1:7777/", {
      headers: { host: "np-48875-s10.tail7a2485.ts.net:10000", "x-forwarded-proto": "https" },
    });
    expect(requestOrigin(req)).toBe(tailnet);
  });
});

describe("isOriginAllowed", () => {
  test("allows any origin when bound to loopback", () => {
    const req = new Request("http://127.0.0.1:7777/api/campaigns/x/ws", {
      headers: { origin: tailnet, host: "np-48875-s10.tail7a2485.ts.net:10000" },
    });
    expect(isOriginAllowed(req, { allowAnyOrigin: true, allowedOrigins: [] })).toBe(true);
  });

  test("allows a missing Origin (non-browser clients)", () => {
    const req = new Request("http://127.0.0.1:7777/api/campaigns/x/ws");
    expect(isOriginAllowed(req, { allowAnyOrigin: false, allowedOrigins: [] })).toBe(true);
  });

  test("allows the request's own origin when --lan is set", () => {
    const req = new Request("http://192.168.1.5:7777/api/campaigns/x/ws", {
      headers: { origin: "http://192.168.1.5:7777", host: "192.168.1.5:7777" },
    });
    expect(isOriginAllowed(req, { allowAnyOrigin: false, allowedOrigins: [] })).toBe(true);
  });

  test("allows an explicit --allowed-origin", () => {
    const req = new Request("http://127.0.0.1:7777/api/campaigns/x/ws", {
      headers: { origin: tailnet, host: "127.0.0.1:7777" },
    });
    expect(isOriginAllowed(req, { allowAnyOrigin: false, allowedOrigins: [tailnet] })).toBe(true);
  });

  test("rejects a foreign origin when not on loopback", () => {
    const req = new Request("http://192.168.1.5:7777/api/campaigns/x/ws", {
      headers: { origin: "https://evil.example", host: "192.168.1.5:7777" },
    });
    expect(isOriginAllowed(req, { allowAnyOrigin: false, allowedOrigins: [] })).toBe(false);
  });
});

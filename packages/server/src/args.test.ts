import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { DEFAULT_PORT, fallbackPortWarning, flagsFromArgv, parseArgs } from "./args.ts";

describe("flagsFromArgv", () => {
  test("drops bun script path", () => {
    expect(flagsFromArgv(["bun", "packages/server/src/main.ts", "--no-browser"])).toEqual([
      "--no-browser",
    ]);
  });

  test("keeps flags after a compiled exe", () => {
    expect(flagsFromArgv(["gm-engine.exe", "--port", "17777"])).toEqual(["--port", "17777"]);
  });
});

describe("parseArgs", () => {
  test("defaults", () => {
    const opts = parseArgs(["bun", "main.ts"]);
    expect(opts.port).toBe(DEFAULT_PORT);
    expect(opts.portExplicit).toBe(false);
    expect(opts.noBrowser).toBe(false);
    expect(opts.lan).toBe(false);
    expect(opts.allowedOrigins).toEqual([]);
    expect(opts.dataDir).toBeUndefined();
  });

  test("parses flags", () => {
    const opts = parseArgs([
      "bun",
      "main.ts",
      "--port",
      "0",
      "--no-browser",
      "--data-dir",
      "/tmp/gmdata",
      "--lan",
    ]);
    expect(opts.port).toBe(0);
    expect(opts.portExplicit).toBe(true);
    expect(opts.noBrowser).toBe(true);
    expect(opts.dataDir).toBe("/tmp/gmdata");
    expect(opts.lan).toBe(true);
    expect(opts.allowedOrigins).toEqual([]);
  });

  test("parses --allowed-origin, repeatable", () => {
    const opts = parseArgs([
      "exe",
      "--allowed-origin",
      "https://np-48875-s10.tail7a2485.ts.net:10000",
      "--allowed-origin=http://localhost:7777",
    ]);
    expect(opts.allowedOrigins).toEqual([
      "https://np-48875-s10.tail7a2485.ts.net:10000",
      "http://localhost:7777",
    ]);
  });

  test("rejects an invalid --allowed-origin", () => {
    expect(() => parseArgs(["exe", "--allowed-origin", "not-a-url"])).toThrow(/invalid --allowed-origin/);
    expect(() => parseArgs(["exe", "--allowed-origin", "https://example.com/path"])).toThrow(
      /invalid --allowed-origin/,
    );
  });

  test("parses --port=N", () => {
    expect(parseArgs(["exe", "--port=1234"]).port).toBe(1234);
  });

  test("rejects unknown flags", () => {
    expect(() => parseArgs(["exe", "--wat"])).toThrow(/unknown argument/);
  });

  test("--port N is identity (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 65535 }), (port) => {
        const parsed = parseArgs(["gm-engine.exe", "--port", String(port)]);
        expect(parsed.port).toBe(port);
        expect(parsed.portExplicit).toBe(true);
        expect(parsed.noBrowser).toBe(false);
        expect(parsed.lan).toBe(false);
      }),
      { numRuns: 50 },
    );
  });
});

describe("fallbackPortWarning", () => {
  test("mentions the requested port and Tailscale", () => {
    const text = fallbackPortWarning(DEFAULT_PORT);
    expect(text).toContain(String(DEFAULT_PORT));
    expect(text).toContain("Tailscale");
    expect(text).toContain("will not reach this process");
  });
});

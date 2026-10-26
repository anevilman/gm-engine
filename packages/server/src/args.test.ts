import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { DEFAULT_PORT, flagsFromArgv, parseArgs } from "./args.ts";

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

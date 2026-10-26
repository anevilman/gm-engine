import { describe, expect, test } from "bun:test";
import { campaignsDir, resolveDataDir } from "./data-dir.ts";

describe("resolveDataDir", () => {
  test("uses --data-dir override", () => {
    expect(
      resolveDataDir({
        override: "/tmp/gmdata",
        platform: "linux",
        env: {},
        home: "/home/u",
      }),
    ).toBe("/tmp/gmdata");
  });

  test("Windows uses APPDATA", () => {
    expect(
      resolveDataDir({
        override: undefined,
        platform: "win32",
        env: { APPDATA: "C:\\Users\\b\\AppData\\Roaming" },
        home: "C:\\Users\\b",
      }),
    ).toBe("C:\\Users\\b\\AppData\\Roaming\\gm-engine");
  });

  test("Linux uses XDG_DATA_HOME when set", () => {
    expect(
      resolveDataDir({
        override: undefined,
        platform: "linux",
        env: { XDG_DATA_HOME: "/custom/share" },
        home: "/home/u",
      }),
    ).toBe("/custom/share/gm-engine");
  });

  test("Linux falls back to ~/.local/share/gm-engine", () => {
    expect(
      resolveDataDir({
        override: undefined,
        platform: "linux",
        env: {},
        home: "/home/u",
      }),
    ).toBe("/home/u/.local/share/gm-engine");
  });

  test("macOS uses Application Support", () => {
    expect(
      resolveDataDir({
        override: undefined,
        platform: "darwin",
        env: {},
        home: "/Users/u",
      }),
    ).toBe("/Users/u/Library/Application Support/gm-engine");
  });

  test("campaigns dir is <data>/campaigns", () => {
    expect(campaignsDir("/tmp/gm-engine", "linux")).toBe("/tmp/gm-engine/campaigns");
  });
});

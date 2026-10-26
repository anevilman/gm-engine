import { describe, expect, test } from "bun:test";
import { browserOpenCommand } from "./open-browser.ts";

describe("browserOpenCommand", () => {
  const url = "http://127.0.0.1:7777";

  test("Windows uses cmd start with an empty title", () => {
    expect(browserOpenCommand("win32", url)).toEqual(["cmd", "/c", "start", "", url]);
  });

  test("macOS uses open", () => {
    expect(browserOpenCommand("darwin", url)).toEqual(["open", url]);
  });

  test("Linux uses xdg-open", () => {
    expect(browserOpenCommand("linux", url)).toEqual(["xdg-open", url]);
  });
});

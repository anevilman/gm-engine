import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, type Command, type CommandEnvelope } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function player(command: Command, cmdId: string): CommandEnvelope {
  return {
    cmdId,
    source: "player",
    actor: { kind: "player", pcId: "ent_pc" },
    visibility: "all",
    command,
  };
}

describe("denial log", () => {
  test("a player undo is rejected, logged, and rebuilds", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-denial-"));
    dirs.push(dir);
    const store = CampaignStore.create(dir, "camp", "Denial");
    const said = store.apply({
      cmdId: "s1",
      source: "player",
      actor: { kind: "gm" },
      visibility: "all",
      command: { kind: "say", speaker: "gm", text: "hi" },
    });
    expect(said.ok).toBe(true);
    const version = store.getState().version;
    const denied = store.apply(player({ kind: "undo" }, "no"));
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.reason).toBe("notPermitted");
      expect(denied.denial?.command.type).toBe("denial");
    }
    expect(store.getState().version).toBe(version + 1);
    const events = store.eventsAfter(0);
    expect(events.some((event) => event.command.type === "say")).toBe(true);
    const denial = events.find((event) => event.command.type === "denial");
    expect(denial?.patches).toEqual([]);
    expect(denial?.actor).toEqual({ kind: "player", pcId: "ent_pc" });
    expect(store.getState().entities).toEqual(said.ok ? said.state.entities : {});
    expect(canonicalJson(store.rebuild())).toBe(canonicalJson(store.readLive()));
    expect(canonicalJson(store.getState())).toBe(canonicalJson(store.rebuild()));
    store.close();
  });
});

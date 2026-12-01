import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "@gm-engine/core";
import type { Command } from "@gm-engine/core";
import { CampaignStore } from "./campaign-store.ts";

function player(command: Command, cmdId: string, causedBy?: number) {
  return {
    cmdId,
    source: "player" as const,
    actor: { kind: "gm" as const },
    visibility: "all" as const,
    ...(causedBy !== undefined ? { causedBy } : {}),
    command,
  };
}

function engine(command: Command, cmdId: string, causedBy: number) {
  return {
    cmdId,
    source: "engine" as const,
    actor: { kind: "engine" as const },
    visibility: "gm" as const,
    causedBy,
    command,
  };
}

describe("detail projection", () => {
  test("detail review survives reopen, and undo removes the causedBy tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-detail-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Lands");
      expect(
        store.apply(player({ kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "region", prompt: "hills" }, "reg")).ok,
      ).toBe(true);
      expect(
        store.apply(player({ kind: "editMap", mapId: "map_reg", patch: [{ op: "set", path: ["description"], value: "GM wrote this." }] }, "desc")).ok,
      ).toBe(true);
      const started = store.apply(player({ kind: "detailItem", id: "map_reg" }, "go"));
      expect(started.ok).toBe(true);
      const seq = started.ok ? started.events[0]?.seq : undefined;
      expect(typeof seq).toBe("number");
      expect(
        store.apply(
          engine(
            {
              kind: "fillDetails",
              id: "map_reg",
              name: "Riverlands",
              description: "GM wrote this.",
              reason: "skipped GM description",
              model: "fake",
              attempt: 1,
            },
            "fill",
            seq as number,
          ),
        ).ok,
      ).toBe(true);
      expect(store.getState().maps["map_reg"]?.name).toBe("Temp");
      expect(store.getState().maps["map_reg"]?.description).toBe("GM wrote this.");
      expect(store.getState().maps["map_reg"]?.descriptionFromGm).toBe(true);
      expect(store.getState().maps["map_reg"]?.detailReview?.skipped).toContain("description");
      const live = canonicalJson(store.getState());
      store.close();
      const reopened = CampaignStore.open(dir, "camp");
      expect(canonicalJson(reopened.getState())).toBe(live);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      const undone = reopened.apply(player({ kind: "undo" }, "undo"));
      expect(undone.ok).toBe(true);
      expect(reopened.getState().maps["map_reg"]?.name).toBe("Temp");
      expect(reopened.getState().maps["map_reg"]?.detailReview).toBeUndefined();
      expect(reopened.eventsAfter(0).some((event) => event.command.type === "detailItem")).toBe(false);
      expect(reopened.eventsAfter(0).some((event) => event.command.type === "fillDetails")).toBe(false);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.getState()));
      expect(reopened.apply(player({ kind: "rewind", toSeq: 0 }, "rewind")).ok).toBe(true);
      expect(reopened.eventsAfter(0)).toEqual([]);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

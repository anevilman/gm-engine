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

describe("linking projection", () => {
  test("links, loose tags, and review flags survive reopen, and undo removes the causedBy tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-links-"));
    try {
      const store = CampaignStore.create(dir, "camp", "Lands");
      expect(store.apply(player({ kind: "createMap", parentMapId: "world", name: "Downs", mapKind: "region", generationTags: ["region"] }, "reg")).ok).toBe(true);
      expect(store.apply(player({ kind: "createMap", name: "Stone", mapKind: "site", generationTags: ["site"] }, "stone")).ok).toBe(true);
      expect(
        store.apply(
          player(
            { kind: "moveMap", mapId: "map_stone", newParent: "map_reg", reason: "on the downs", model: "fake", attempt: 1 },
            "mv",
          ),
        ).ok,
      ).toBe(true);
      expect(
        store.apply(
          player(
            {
              kind: "spawnEntity",
              from: { freeform: { name: "Company", kind: "feature" } as never },
              at: { kind: "map", mapId: "map_reg" },
              generationTags: ["faction"],
            },
            "fac",
          ),
        ).ok,
      ).toBe(true);
      const started = store.apply(player({ kind: "linkWorld" }, "go"));
      expect(started.ok).toBe(true);
      const seq = started.ok ? started.events[0]?.seq : undefined;
      expect(typeof seq).toBe("number");
      expect(
        store.apply(
          engine(
            { kind: "addLink", sourceId: "ent_fac", type: "territory", targetId: "map_reg", reason: "holds the downs", attempt: 1 },
            "ter",
            seq as number,
          ),
        ).ok,
      ).toBe(true);
      expect(store.getState().maps["map_stone"]?.linkReview).toMatchObject({ reason: "on the downs", model: "fake" });
      expect(store.getState().links).toHaveLength(1);
      const live = canonicalJson(store.getState());
      const row = store.database().query("SELECT links FROM campaign").get() as { links: string };
      expect(JSON.parse(row.links)).toHaveLength(1);
      store.close();
      const reopened = CampaignStore.open(dir, "camp");
      expect(canonicalJson(reopened.getState())).toBe(live);
      expect(canonicalJson(reopened.rebuild())).toBe(canonicalJson(reopened.readLive()));
      const undone = reopened.apply(player({ kind: "undo" }, "undo"));
      expect(undone.ok).toBe(true);
      expect(reopened.getState().links).toEqual([]);
      expect(reopened.eventsAfter(0).some((event) => event.command.type === "linkWorld")).toBe(false);
      expect(reopened.eventsAfter(0).some((event) => event.command.type === "addLink")).toBe(false);
      reopened.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

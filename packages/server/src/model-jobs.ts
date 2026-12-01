import { runDetailItem, runLinkingPass, type DetailItemStatus, type ModelPort } from "@gm-engine/ai";
import type { Command } from "@gm-engine/core";
import type { CampaignStore } from "@gm-engine/store";

export type PassStatus = { running: boolean; done: number; total: number; error?: string };

export type DetailLive = {
  running: boolean;
  id?: string;
  ok?: boolean;
  error?: string;
  name?: string;
  description?: string;
};

type Applied = { result: ReturnType<CampaignStore["apply"]> };

type EngineApply = (
  campaignId: string,
  store: CampaignStore,
  causedBy: number,
  command: Command,
  prefix: string,
) => { ok: true; state: ReturnType<CampaignStore["getState"]> } | { ok: false; detail: string };

/**
 * In-memory linking and detail jobs. They call the model port after the start
 * event is logged. Replay and rewind never enter this module.
 */
export function createModelJobs(deps: {
  modelPort: ModelPort;
  publish: (campaignId: string, message: unknown) => void;
  applyEngine: EngineApply;
}) {
  const linking = new Map<string, PassStatus>();
  const detailing = new Map<string, DetailLive>();

  function linkWire(status: PassStatus) {
    return {
      type: "linking" as const,
      running: status.running,
      done: status.done,
      total: status.total,
      ...(status.error ? { error: status.error } : {}),
    };
  }

  function detailWire(status: DetailLive) {
    return {
      type: "detailItem" as const,
      running: status.running,
      ...(status.id ? { id: status.id } : {}),
      ...(status.ok !== undefined ? { ok: status.ok } : {}),
      ...(status.error ? { error: status.error } : {}),
      ...(status.name ? { name: status.name } : {}),
      ...(status.description ? { description: status.description } : {}),
    };
  }

  function publishLinking(campaignId: string) {
    const status = linking.get(campaignId) ?? { running: false, done: 0, total: 0 };
    deps.publish(campaignId, linkWire(status));
  }

  function publishDetailing(campaignId: string) {
    const status = detailing.get(campaignId) ?? { running: false };
    deps.publish(campaignId, detailWire(status));
  }

  function claimLink(campaignId: string): boolean {
    if (linking.get(campaignId)?.running) {
      return false;
    }
    linking.set(campaignId, { running: true, done: 0, total: 0 });
    publishLinking(campaignId);
    return true;
  }

  function stopLink(campaignId: string, error: string) {
    const current = linking.get(campaignId) ?? { running: false, done: 0, total: 0 };
    linking.set(campaignId, { running: false, done: current.done, total: current.total, error });
    publishLinking(campaignId);
  }

  function claimDetail(campaignId: string, id: string): boolean {
    if (detailing.get(campaignId)?.running) {
      return false;
    }
    detailing.set(campaignId, { running: true, id });
    publishDetailing(campaignId);
    return true;
  }

  function stopDetail(campaignId: string, error: string) {
    const current = detailing.get(campaignId) ?? { running: false };
    detailing.set(campaignId, {
      running: false,
      ...(current.id ? { id: current.id } : {}),
      ok: false,
      error,
    });
    publishDetailing(campaignId);
  }

  function storeDetail(campaignId: string, status: DetailItemStatus) {
    detailing.set(campaignId, {
      running: status.running,
      id: status.id,
      ...(status.ok !== undefined ? { ok: status.ok } : {}),
      ...(status.error ? { error: status.error } : {}),
      ...(status.name ? { name: status.name } : {}),
      ...(status.description ? { description: status.description } : {}),
    });
    publishDetailing(campaignId);
  }

  function beginDetail(campaignId: string, store: CampaignStore, applied: Applied, id: string) {
    if (!applied.result.ok) {
      stopDetail(campaignId, applied.result.detail);
      return;
    }
    const seq = applied.result.events[0]?.seq;
    if (typeof seq !== "number") {
      stopDetail(campaignId, "detailItem logged no event");
      return;
    }
    void runDetailJob(campaignId, store, seq, id);
  }

  async function runDetailJob(campaignId: string, store: CampaignStore, causedBy: number, id: string) {
    try {
      await runDetailItem({
        state: store.getState(),
        id,
        port: deps.modelPort,
        apply: (command: Command) => deps.applyEngine(campaignId, store, causedBy, command, "d"),
        onProgress: (progress) => {
          storeDetail(campaignId, progress);
        },
      });
    } catch (error) {
      stopDetail(campaignId, error instanceof Error ? error.message : "detail failed");
    }
  }

  function beginLink(campaignId: string, store: CampaignStore, applied: Applied) {
    if (!applied.result.ok) {
      stopLink(campaignId, applied.result.detail);
      return;
    }
    const seq = applied.result.events[0]?.seq;
    if (typeof seq !== "number") {
      stopLink(campaignId, "linkWorld logged no event");
      return;
    }
    void runLinkJob(campaignId, store, seq);
  }

  async function runLinkJob(campaignId: string, store: CampaignStore, causedBy: number) {
    try {
      await runLinkingPass({
        state: store.getState(),
        port: deps.modelPort,
        apply: (command: Command) => deps.applyEngine(campaignId, store, causedBy, command, "l"),
        onProgress: (progress) => {
          linking.set(campaignId, progress);
          publishLinking(campaignId);
        },
      });
    } catch (error) {
      stopLink(campaignId, error instanceof Error ? error.message : "linking failed");
    }
  }

  return {
    linkingStatus(campaignId: string): PassStatus {
      return linking.get(campaignId) ?? { running: false, done: 0, total: 0 };
    },
    detailStatus(campaignId: string): DetailLive {
      return detailing.get(campaignId) ?? { running: false };
    },
    /** `null` when the command may proceed. A string is the 409 detail. */
    claim(campaignId: string, command: Command): string | null {
      if (command.kind === "linkWorld") {
        return claimLink(campaignId) ? null : "linking already running";
      }
      if (command.kind === "detailItem") {
        return claimDetail(campaignId, command.id) ? null : "detail already running";
      }
      return null;
    },
    start(campaignId: string, store: CampaignStore, applied: Applied, command: Command) {
      if (command.kind === "linkWorld") {
        beginLink(campaignId, store, applied);
        return;
      }
      if (command.kind === "detailItem") {
        beginDetail(campaignId, store, applied, command.id);
      }
    },
  };
}

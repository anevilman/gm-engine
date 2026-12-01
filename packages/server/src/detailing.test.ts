import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelCall, ModelPort, ModelResult } from "@gm-engine/ai";
import { installTestFixtures, restoreTestFixtures } from "../../core/src/__fixtures__/with-test-activities.ts";
import { createApp, createHandler } from "./handler.ts";

const notice = "NOTICE";
const homepage = "<html></html>";

function handlerFor(tmp: string, modelPort: ModelPort) {
  return createHandler({
    dataDir: tmp,
    version: "0.0.0",
    homepageHtml: homepage,
    debugHtml: "<html></html>",
    noticeText: notice,
    modelPort,
  });
}

function envelope(command: unknown, cmdId: string) {
  return {
    cmdId,
    source: "player",
    actor: { kind: "gm" },
    visibility: "all",
    command,
  };
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function answer(call: ModelCall): ModelResult {
  const properties = call.schema["properties"];
  const fields = properties && typeof properties === "object" ? (properties as Record<string, unknown>) : {};
  const user = call.messages.find((message) => message.role === "user")?.content ?? "";
  const json: Record<string, string> = {};
  if ("description" in fields) {
    const existing = /^ {2}description: (.+)$/m.exec(user)?.[1];
    json["description"] = existing ? `${existing} More quiet road.` : "A quiet stretch of road.";
  }
  if ("name" in fields) {
    json["name"] = "Millrace Hollow";
  }
  return { ok: true, json, model: "fake", attempt: 1 };
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("detail item job", () => {
  test("detailItem returns immediately, rejects a second start, and reports that item", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-detail-"));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        if (calls === 1) {
          await gate;
        }
        return answer(call);
      },
    };
    const handler = handlerFor(tmp, port);
    const created = await bodyOf(
      await handler(new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "Lands" }) })),
    );
    const id = created["id"] as string;
    expect(
      (
        await handler(
          new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "createWorld", generatorId: "world.classic-fantasy", seed: "detail" }, "world")),
          }),
        )
      ).status,
    ).toBe(200);
    const world = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/state`)));
    const itemId = world["worldMapId"] as string;
    const started = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "detailItem", id: itemId }, "go")),
      }),
    );
    expect(started.status).toBe(200);
    const again = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "detailItem", id: itemId }, "go2")),
      }),
    );
    expect(again.status).toBe(409);
    const againBody = await bodyOf(again);
    expect(againBody["reason"]).toBe("invariant");
    expect(againBody["detail"]).toBe("detail already running");
    const busy = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    expect(busy["running"]).toBe(true);
    expect(busy["id"]).toBe(itemId);
    expect(busy["ok"]).toBeUndefined();
    release();
    let done = busy;
    for (let i = 0; i < 200 && done["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    }
    expect(done["running"]).toBe(false);
    expect(done["id"]).toBe(itemId);
    expect(done["ok"]).toBe(true);
    expect(done["error"]).toBeUndefined();
    expect(typeof done["name"]).toBe("string");
    expect((done["name"] as string).length).toBeGreaterThan(0);
    expect(typeof done["description"]).toBe("string");
    expect((done["description"] as string).length).toBeGreaterThan(0);
    expect(calls).toBeGreaterThan(0);
  });

  test("a down model is reported on the progress record and does not fail the HTTP command", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-detail-down-"));
    const port: ModelPort = {
      async complete() {
        return { ok: false, code: "timeout", detail: "request timed out", attempt: 1 };
      },
    };
    const handler = handlerFor(tmp, port);
    const created = await bodyOf(
      await handler(new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "Lands" }) })),
    );
    const id = created["id"] as string;
    expect(
      (
        await handler(
          new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "createWorld", generatorId: "world.classic-fantasy", seed: "down" }, "world")),
          }),
        )
      ).status,
    ).toBe(200);
    const world = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/state`)));
    const itemId = world["worldMapId"] as string;
    const started = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "detailItem", id: itemId }, "go")),
      }),
    );
    expect(started.status).toBe(200);
    let status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    for (let i = 0; i < 200 && status["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    }
    expect(status["running"]).toBe(false);
    expect(status["id"]).toBe(itemId);
    expect(status["ok"]).toBe(false);
    expect(status["error"]).toBe("timeout: request timed out");
  });

  test("a thrown model error is reported on the status and does not fail the HTTP command", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-detail-throw-"));
    const port: ModelPort = {
      async complete() {
        throw new Error("connect ECONNREFUSED");
      },
    };
    const handler = handlerFor(tmp, port);
    const created = await bodyOf(
      await handler(new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "Lands" }) })),
    );
    const id = created["id"] as string;
    expect(
      (
        await handler(
          new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill")),
          }),
        )
      ).status,
    ).toBe(200);
    const started = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "detailItem", id: "map_mill" }, "go")),
      }),
    );
    expect(started.status).toBe(200);
    let status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    for (let i = 0; i < 200 && status["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    }
    expect(status["running"]).toBe(false);
    expect(status["id"]).toBe("map_mill");
    expect(status["ok"]).toBe(false);
    expect(status["error"]).toBe("transport: connect ECONNREFUSED");
  });

  test("the websocket sends detailItem running, ok, and error frames", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-detail-ws-"));
    const port: ModelPort = {
      async complete(call) {
        return answer(call);
      },
    };
    const app = createApp({
      dataDir: tmp,
      version: "0.0.0",
      homepageHtml: homepage,
      debugHtml: "<html></html>",
      noticeText: notice,
      modelPort: port,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, bunServer) => app.fetch(req, bunServer),
      websocket: app.websocket,
    });
    type Frame = { type?: string; running?: boolean; id?: string; ok?: boolean; error?: string; name?: string; description?: string };
    const messages: Frame[] = [];
    try {
      const created = (await (
        await fetch(`http://127.0.0.1:${server.port}/api/campaigns`, { method: "POST", body: JSON.stringify({ name: "Lands" }) })
      ).json()) as { id: string };
      expect(
        (
          await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${created.id}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill")),
          })
        ).status,
      ).toBe(200);
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/campaigns/${created.id}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => resolve());
        ws.addEventListener("error", () => reject(new Error("websocket failed")));
      });
      ws.onmessage = (ev) => {
        messages.push(JSON.parse(String(ev.data)) as Frame);
      };
      const posted = await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${created.id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "detailItem", id: "map_mill" }, "go")),
      });
      expect(posted.status).toBe(200);
      const start = Date.now();
      while (!messages.some((message) => message.type === "detailItem" && message.running === false) && Date.now() - start < 4000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const frames = messages.filter((message) => message.type === "detailItem");
      expect(frames.some((message) => message.running === true && message.id === "map_mill")).toBe(true);
      const done = frames.find((message) => message.running === false);
      expect(done).toMatchObject({
        type: "detailItem",
        running: false,
        id: "map_mill",
        ok: true,
        name: "Temp",
        description: "A quiet stretch of road.",
      });
      ws.close();
    } finally {
      server.stop(true);
      app.close();
    }

    const errorTmp = mkdtempSync(join(tmpdir(), "gm-detail-ws-err-"));
    const errorPort: ModelPort = {
      async complete() {
        return { ok: false, code: "transport", detail: "connect ECONNREFUSED", attempt: 1 };
      },
    };
    const errorApp = createApp({
      dataDir: errorTmp,
      version: "0.0.0",
      homepageHtml: homepage,
      debugHtml: "<html></html>",
      noticeText: notice,
      modelPort: errorPort,
    });
    const errorServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, bunServer) => errorApp.fetch(req, bunServer),
      websocket: errorApp.websocket,
    });
    const errorMessages: Frame[] = [];
    try {
      const created = (await (
        await fetch(`http://127.0.0.1:${errorServer.port}/api/campaigns`, { method: "POST", body: JSON.stringify({ name: "Lands" }) })
      ).json()) as { id: string };
      await fetch(`http://127.0.0.1:${errorServer.port}/api/campaigns/${created.id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill")),
      });
      const ws = new WebSocket(`ws://127.0.0.1:${errorServer.port}/api/campaigns/${created.id}/ws`);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => resolve());
        ws.addEventListener("error", () => reject(new Error("websocket failed")));
      });
      ws.onmessage = (ev) => {
        errorMessages.push(JSON.parse(String(ev.data)) as Frame);
      };
      expect(
        (
          await fetch(`http://127.0.0.1:${errorServer.port}/api/campaigns/${created.id}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "detailItem", id: "map_mill" }, "go")),
          })
        ).status,
      ).toBe(200);
      const start = Date.now();
      while (!errorMessages.some((message) => message.type === "detailItem" && message.running === false) && Date.now() - start < 4000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const done = errorMessages.find((message) => message.type === "detailItem" && message.running === false);
      expect(done).toMatchObject({
        type: "detailItem",
        running: false,
        id: "map_mill",
        ok: false,
        error: "transport: connect ECONNREFUSED",
      });
      ws.close();
    } finally {
      errorServer.stop(true);
      errorApp.close();
    }
  });

  test("reopen, undo, and rewind do not call the model", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-detail-replay-"));
    let calls = 0;
    const port: ModelPort = {
      async complete(call) {
        calls += 1;
        return answer(call);
      },
    };
    const app = createApp({
      dataDir: tmp,
      version: "0.0.0",
      homepageHtml: homepage,
      debugHtml: "<html></html>",
      noticeText: notice,
      modelPort: port,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, bunServer) => app.fetch(req, bunServer),
      websocket: app.websocket,
    });
    let campaignId = "";
    try {
      const created = (await (
        await fetch(`http://127.0.0.1:${server.port}/api/campaigns`, { method: "POST", body: JSON.stringify({ name: "Lands" }) })
      ).json()) as { id: string };
      campaignId = created.id;
      expect(
        (
          await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "createMap", parentMapId: "world", name: "Temp", mapKind: "site", prompt: "a mill" }, "mill")),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "detailItem", id: "map_mill" }, "go")),
          })
        ).status,
      ).toBe(200);
      const start = Date.now();
      let running = true;
      while (running && Date.now() - start < 4000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        const status = (await (await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${campaignId}/detail-item`)).json()) as {
          running?: boolean;
        };
        running = status.running === true;
      }
      expect(calls).toBeGreaterThan(0);
      const after = calls;
      expect(
        (
          await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "undo" }, "undo")),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "rewind", toSeq: 0 }, "rewind")),
          })
        ).status,
      ).toBe(200);
      expect(calls).toBe(after);
    } finally {
      server.stop(true);
      app.close();
    }

    let replayCalls = 0;
    const replayPort: ModelPort = {
      async complete() {
        replayCalls += 1;
        return { ok: false, code: "transport", detail: "replay", attempt: 1 };
      },
    };
    const reopened = createApp({
      dataDir: tmp,
      version: "0.0.0",
      homepageHtml: homepage,
      debugHtml: "<html></html>",
      noticeText: notice,
      modelPort: replayPort,
    });
    const replayServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, bunServer) => reopened.fetch(req, bunServer),
      websocket: reopened.websocket,
    });
    try {
      const state = await fetch(`http://127.0.0.1:${replayServer.port}/api/campaigns/${campaignId}/state`);
      expect(state.status).toBe(200);
      expect(
        (
          await fetch(`http://127.0.0.1:${replayServer.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(
              envelope({ kind: "createMap", parentMapId: "world", name: "Later", mapKind: "site", prompt: "later" }, "later"),
            ),
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`http://127.0.0.1:${replayServer.port}/api/campaigns/${campaignId}/commands`, {
            method: "POST",
            body: JSON.stringify(envelope({ kind: "rewind", toSeq: 0 }, "rewind2")),
          })
        ).status,
      ).toBe(200);
      expect(replayCalls).toBe(0);
    } finally {
      replayServer.stop(true);
      reopened.close();
    }
  });
});

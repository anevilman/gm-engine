import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelCall, ModelPort, ModelResult } from "@gm-engine/ai";
import { installTestFixtures, restoreTestFixtures } from "../../core/src/__fixtures__/with-test-activities.ts";
import { createHandler } from "./handler.ts";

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
    const busy = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    expect(busy["running"]).toBe(true);
    expect(busy["id"]).toBe(itemId);
    release();
    let done = busy;
    for (let i = 0; i < 200 && done["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/detail-item`)));
    }
    expect(done["running"]).toBe(false);
    expect(done["id"]).toBe(itemId);
    expect(done["ok"]).toBe(true);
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
});

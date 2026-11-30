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
  if (call.schemaName === "placement") {
    const ids = enumAt(call.schema, ["properties", "parentId"]);
    return { ok: true, json: { parentId: ids[0], reason: "fits" }, model: "fake", attempt: 1 };
  }
  return { ok: true, json: { links: [] }, model: "fake", attempt: 1 };
}

function enumAt(schema: Record<string, unknown>, path: string[]): string[] {
  let node: unknown = schema;
  for (const key of path) {
    if (!node || typeof node !== "object") {
      return [];
    }
    node = (node as Record<string, unknown>)[key];
  }
  const values = node && typeof node === "object" ? (node as { enum?: unknown }).enum : undefined;
  return Array.isArray(values) ? values.filter((item): item is string => typeof item === "string") : [];
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("linking job", () => {
  test("linkWorld returns immediately, rejects a second start, and reports progress", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-link-"));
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
    const world = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "createWorld", generatorId: "world.classic-fantasy", seed: "link" }, "world")),
      }),
    );
    expect(world.status).toBe(200);

    const started = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "linkWorld" }, "go")),
      }),
    );
    expect(started.status).toBe(200);
    const health = await handler(new Request("http://127.0.0.1/health"));
    expect(health.status).toBe(200);
    const said = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "say", speaker: "gm", text: "still here" }, "say")),
      }),
    );
    expect(said.status).toBe(200);
    const again = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "linkWorld" }, "go2")),
      }),
    );
    expect(again.status).toBe(409);
    const busy = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/linking`)));
    expect(busy["running"]).toBe(true);
    release();
    let done = busy;
    for (let i = 0; i < 100 && done["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      done = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/linking`)));
    }
    expect(done["running"]).toBe(false);
    expect(Number(done["total"])).toBeGreaterThan(0);
    expect(calls).toBeGreaterThan(0);
  });

  test("a down model does not fail the HTTP command, and a resolved fallback clears the progress error", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-link-down-"));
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
    const started = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "linkWorld" }, "go")),
      }),
    );
    expect(started.status).toBe(200);
    let status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/linking`)));
    for (let i = 0; i < 100 && status["running"] === true; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/linking`)));
    }
    expect(status["running"]).toBe(false);
    expect(status["error"]).toBeUndefined();
    expect(Number(status["done"])).toBe(Number(status["total"]));
  });
});

import { describe, expect, test } from "bun:test";
import { createLmStudioPort } from "./lmstudio.ts";
import type { ModelCall } from "./types.ts";

const call: ModelCall = {
  messages: [
    { role: "system", content: "json only" },
    { role: "user", content: "place" },
  ],
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["parentId", "reason"],
    properties: {
      parentId: { type: "string", enum: ["map_a"] },
      reason: { type: "string", maxLength: 200 },
    },
  },
  schemaName: "placement",
};

function completion(content: string, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("LM Studio adapter", () => {
  test("posts json_schema chat completions and skips the model list when the model is set", async () => {
    const seen: { url: string; body?: unknown; authorization?: string }[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        const body = req.method === "POST" ? ((await req.json()) as unknown) : undefined;
        seen.push({ url: url.pathname, body, authorization: req.headers.get("authorization") ?? undefined });
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    try {
      const port = createLmStudioPort({
        baseUrl: `http://127.0.0.1:${server.port}`,
        model: "loaded-model",
        timeoutMs: 5000,
        apiKey: "lm-studio",
      });
      const result = await port.complete(call);
      expect(result).toEqual({ ok: true, json: { parentId: "map_a", reason: "fits" }, model: "loaded-model", attempt: 1 });
      expect(seen.map((row) => row.url)).toEqual(["/v1/chat/completions"]);
      expect(seen[0]?.authorization).toBe("Bearer lm-studio");
      expect(seen[0]?.body).toMatchObject({
        model: "loaded-model",
        temperature: 0.3,
        max_tokens: 2000,
        response_format: { type: "json_schema", json_schema: { name: "placement", strict: true, schema: call.schema } },
      });
    } finally {
      server.stop(true);
    }
  });

  test("retries once on empty content and on schema-invalid JSON, and not on a timeout", async () => {
    let emptyPosts = 0;
    const empty = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        emptyPosts += 1;
        if (emptyPosts === 1) {
          return completion("");
        }
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    let badPosts = 0;
    const bad = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => {
        badPosts += 1;
        return completion("not json");
      },
    });
    let slowPosts = 0;
    const slow = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async () => {
        slowPosts += 1;
        await new Promise((resolve) => setTimeout(resolve, 400));
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    try {
      const retried = await createLmStudioPort({
        baseUrl: `http://127.0.0.1:${empty.port}`,
        model: "m",
        timeoutMs: 5000,
        apiKey: "lm-studio",
      }).complete(call);
      expect(retried.ok).toBe(true);
      expect(emptyPosts).toBe(2);

      const invalid = await createLmStudioPort({
        baseUrl: `http://127.0.0.1:${bad.port}`,
        model: "m",
        timeoutMs: 5000,
        apiKey: "lm-studio",
      }).complete(call);
      expect(invalid).toMatchObject({ ok: false, code: "invalid" });
      expect(badPosts).toBe(2);

      const timed = await createLmStudioPort({
        baseUrl: `http://127.0.0.1:${slow.port}`,
        model: "m",
        timeoutMs: 40,
        apiKey: "lm-studio",
      }).complete(call);
      expect(timed).toMatchObject({ ok: false, code: "timeout" });
      expect(slowPosts).toBe(1);
    } finally {
      empty.stop(true);
      bad.stop(true);
      slow.stop(true);
    }
  });

  test("uses the first loaded model when LMSTUDIO_MODEL is unset, and runs one call at a time", async () => {
    let inFlight = 0;
    let maxFlight = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        if (url.pathname === "/v1/models") {
          return Response.json({ data: [{ id: "first-model" }, { id: "second-model" }] });
        }
        inFlight += 1;
        maxFlight = Math.max(maxFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 30));
        inFlight -= 1;
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    try {
      const port = createLmStudioPort({
        baseUrl: `http://127.0.0.1:${server.port}`,
        timeoutMs: 5000,
        apiKey: "lm-studio",
      });
      const [first, second] = await Promise.all([port.complete(call), port.complete(call)]);
      expect(first).toMatchObject({ ok: true, model: "first-model" });
      expect(second).toMatchObject({ ok: true, model: "first-model" });
      expect(maxFlight).toBe(1);
    } finally {
      server.stop(true);
    }
  });
});

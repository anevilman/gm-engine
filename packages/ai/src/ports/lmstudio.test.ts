import { describe, expect, test } from "bun:test";
import { createLmStudioPort, lmStudioConfig } from "./lmstudio.ts";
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

function config(port: number | undefined, extra?: { model?: string; timeoutMs?: number; maxTokens?: number }) {
  if (port === undefined) {
    throw new Error("server port");
  }
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: extra?.timeoutMs ?? 5000,
    maxTokens: extra?.maxTokens ?? 10000,
    apiKey: "lm-studio",
    ...(extra?.model ? { model: extra.model } : {}),
  };
}

describe("LM Studio adapter", () => {
  test("reads LMSTUDIO_MAX_TOKENS and LMSTUDIO_TIMEOUT_MS from the env and the config", () => {
    expect(lmStudioConfig({})).toMatchObject({
      baseUrl: "http://127.0.0.1:1234",
      timeoutMs: 600000,
      maxTokens: 10000,
      apiKey: "lm-studio",
    });
    expect(lmStudioConfig({ LMSTUDIO_MAX_TOKENS: "4096", LMSTUDIO_TIMEOUT_MS: "90" })).toMatchObject({
      maxTokens: 4096,
      timeoutMs: 90,
    });
    expect(lmStudioConfig({ LMSTUDIO_MAX_TOKENS: "0", LMSTUDIO_TIMEOUT_MS: "nope" })).toMatchObject({
      maxTokens: 10000,
      timeoutMs: 600000,
    });
  });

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
      const port = createLmStudioPort(config(server.port, { model: "loaded-model" }));
      const result = await port.complete(call);
      expect(result).toEqual({ ok: true, json: { parentId: "map_a", reason: "fits" }, model: "loaded-model", attempt: 1 });
      expect(seen.map((row) => row.url)).toEqual(["/v1/chat/completions"]);
      expect(seen[0]?.authorization).toBe("Bearer lm-studio");
      expect(seen[0]?.body).toMatchObject({
        model: "loaded-model",
        temperature: 0.3,
        max_tokens: 10000,
        response_format: { type: "json_schema", json_schema: { name: "placement", strict: true, schema: call.schema } },
      });
      const capped = await createLmStudioPort(config(server.port, { model: "loaded-model", maxTokens: 4096 })).complete({
        ...call,
        maxTokens: 128,
      });
      expect(capped.ok).toBe(true);
      expect(seen.at(-1)?.body).toMatchObject({ max_tokens: 128 });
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
      const retried = await createLmStudioPort(config(empty.port, { model: "m" })).complete(call);
      expect(retried.ok).toBe(true);
      expect(emptyPosts).toBe(2);

      const invalid = await createLmStudioPort(config(bad.port, { model: "m" })).complete(call);
      expect(invalid).toMatchObject({ ok: false, code: "invalid" });
      expect(badPosts).toBe(2);

      const timed = await createLmStudioPort(config(slow.port, { model: "m", timeoutMs: 40 })).complete(call);
      expect(timed).toMatchObject({ ok: false, code: "timeout" });
      expect(slowPosts).toBe(1);
    } finally {
      empty.stop(true);
      bad.stop(true);
      slow.stop(true);
    }
  });

  test("uses the first loaded chat model when LMSTUDIO_MODEL is unset, and runs one call at a time", async () => {
    let inFlight = 0;
    let maxFlight = 0;
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        const url = new URL(req.url);
        paths.push(url.pathname);
        if (url.pathname === "/api/v0/models") {
          return Response.json({
            data: [
              { id: "embed", type: "embedding", state: "loaded" },
              { id: "idle-llm", type: "llm", state: "not-loaded" },
              { id: "vision", type: "vlm", state: "loaded" },
              { id: "later-llm", type: "llm", state: "loaded" },
            ],
          });
        }
        if (url.pathname === "/v1/models") {
          return Response.json({ data: [{ id: "should-not-use" }] });
        }
        inFlight += 1;
        maxFlight = Math.max(maxFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 30));
        inFlight -= 1;
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    try {
      const port = createLmStudioPort(config(server.port));
      const [first, second] = await Promise.all([port.complete(call), port.complete(call)]);
      expect(first).toMatchObject({ ok: true, model: "vision" });
      expect(second).toMatchObject({ ok: true, model: "vision" });
      expect(maxFlight).toBe(1);
      expect(paths.filter((path) => path === "/api/v0/models")).toEqual(["/api/v0/models"]);
      expect(paths).not.toContain("/v1/models");
      expect(paths.some((path) => path.includes("load"))).toBe(false);
    } finally {
      server.stop(true);
    }
  });

  test("a loaded embedding is not chosen when no chat model is loaded", async () => {
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req) => {
        const url = new URL(req.url);
        paths.push(url.pathname);
        if (url.pathname === "/api/v0/models") {
          return Response.json({
            data: [
              { id: "embed", type: "embedding", state: "loaded" },
              { id: "idle-llm", type: "llm", state: "not-loaded" },
            ],
          });
        }
        return Response.json({ data: [{ id: "from-v1" }] });
      },
    });
    try {
      const result = await createLmStudioPort(config(server.port)).complete(call);
      expect(result).toMatchObject({ ok: false, code: "transport" });
      expect(paths).toEqual(["/api/v0/models"]);
    } finally {
      server.stop(true);
    }
  });

  test("falls back to the first chat-capable /v1/models id when /api/v0/models is unavailable", async () => {
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req) => {
        const url = new URL(req.url);
        paths.push(url.pathname);
        if (url.pathname === "/api/v0/models") {
          return new Response("missing", { status: 404 });
        }
        if (url.pathname === "/v1/models") {
          return Response.json({
            data: [{ id: "embed-v1", type: "embedding" }, { id: "chat-v1" }, { id: "second" }],
          });
        }
        return completion(JSON.stringify({ parentId: "map_a", reason: "fits" }));
      },
    });
    try {
      const port = createLmStudioPort(config(server.port));
      const first = await port.complete(call);
      const second = await port.complete(call);
      expect(first).toMatchObject({ ok: true, model: "chat-v1" });
      expect(second).toMatchObject({ ok: true, model: "chat-v1" });
      expect(paths.filter((path) => path === "/api/v0/models")).toEqual(["/api/v0/models"]);
      expect(paths.filter((path) => path === "/v1/models")).toEqual(["/v1/models"]);
    } finally {
      server.stop(true);
    }
  });
});

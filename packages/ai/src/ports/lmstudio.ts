import { errorText, isTimeout, timeoutError } from "./fetch-error.ts";
import { firstChatCapable, firstLoadedChat, readModelList, type FetchLike } from "./model-list.ts";
import { matchesJsonSchema } from "./schema.ts";
import type { LmStudioConfig, ModelCall, ModelPort, ModelResult } from "./types.ts";

const DEFAULT_TEMPERATURE = 0.3;
const DEFAULT_MAX_TOKENS = 10000;
const DEFAULT_TIMEOUT_MS = 600000;

function positiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function lmStudioConfig(env: Record<string, string | undefined>): LmStudioConfig {
  const raw = env["LMSTUDIO_URL"]?.trim() || "http://127.0.0.1:1234";
  const model = env["LMSTUDIO_MODEL"]?.trim();
  return {
    baseUrl: raw.replace(/\/+$/, ""),
    ...(model ? { model } : {}),
    timeoutMs: positiveNumber(env["LMSTUDIO_TIMEOUT_MS"], DEFAULT_TIMEOUT_MS),
    maxTokens: positiveNumber(env["LMSTUDIO_MAX_TOKENS"], DEFAULT_MAX_TOKENS),
    apiKey: "lm-studio",
  };
}

/**
 * OpenAI-compatible chat completions on LM Studio.
 * One item can cause up to four POSTs: this adapter retries once on empty or
 * schema-invalid content, and a pass may call `complete()` a second time.
 * A timeout or a transport failure is not retried here.
 * Calls on one adapter run one at a time. Never loads, unloads, or switches models.
 *
 * When `model` is unset, the first `GET /api/v0/models` entry with `state === "loaded"`
 * and type `llm` or `vlm` is used (embedding models are skipped). That choice is cached
 * on this adapter. If that endpoint is unavailable or errors, the first chat-capable id
 * from `GET /v1/models` is used instead. A successful native list with nothing loaded
 * does not fall through to `/v1/models`.
 */
export function createLmStudioPort(config: LmStudioConfig, fetchImpl: FetchLike = fetch): ModelPort {
  let tail: Promise<void> = Promise.resolve();
  let resolvedModel: string | undefined = config.model;
  const maxTokens = Number.isFinite(config.maxTokens) && config.maxTokens > 0 ? config.maxTokens : DEFAULT_MAX_TOKENS;

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = tail.then(job, job);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function modelId(): Promise<string> {
    if (resolvedModel) {
      return resolvedModel;
    }
    const native = await readModelList(fetchImpl, config.baseUrl, config.apiKey, config.timeoutMs, "/api/v0/models");
    if (native.status === "ok") {
      const id = firstLoadedChat(native.rows);
      if (!id) {
        throw new Error("no model loaded");
      }
      resolvedModel = id;
      return id;
    }
    const listed = await readModelList(fetchImpl, config.baseUrl, config.apiKey, config.timeoutMs, "/v1/models");
    if (listed.status === "timeout") {
      throw timeoutError();
    }
    if (listed.status !== "ok") {
      throw new Error(native.status === "timeout" ? "models unavailable" : `models ${native.detail}`);
    }
    const id = firstChatCapable(listed.rows);
    if (!id) {
      throw new Error("no model loaded");
    }
    resolvedModel = id;
    return id;
  }

  async function once(call: ModelCall, model: string): Promise<{ kind: "ok"; json: unknown } | { kind: "empty" } | { kind: "invalid"; detail: string } | { kind: "timeout" } | { kind: "transport"; detail: string }> {
    let response: Response;
    try {
      response = await fetchImpl(`${config.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: call.messages,
          temperature: call.temperature ?? DEFAULT_TEMPERATURE,
          max_tokens: call.maxTokens ?? maxTokens,
          response_format: {
            type: "json_schema",
            json_schema: { name: call.schemaName, strict: true, schema: call.schema },
          },
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      if (isTimeout(error)) {
        return { kind: "timeout" };
      }
      return { kind: "transport", detail: errorText(error) };
    }
    if (!response.ok) {
      return { kind: "transport", detail: `completions ${response.status}` };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      return { kind: "invalid", detail: errorText(error) };
    }
    const content = readContent(body);
    if (content === undefined || content.trim() === "") {
      return { kind: "empty" };
    }
    let json: unknown;
    try {
      json = JSON.parse(content) as unknown;
    } catch (error) {
      return { kind: "invalid", detail: errorText(error) };
    }
    if (!matchesJsonSchema(call.schema, json)) {
      return { kind: "invalid", detail: "response did not match the schema" };
    }
    return { kind: "ok", json };
  }

  return {
    complete(call) {
      return enqueue(async (): Promise<ModelResult> => {
        let model: string;
        try {
          model = await modelId();
        } catch (error) {
          if (isTimeout(error)) {
            return { ok: false, code: "timeout", detail: "model list timed out", attempt: 1 };
          }
          return { ok: false, code: "transport", detail: errorText(error), attempt: 1 };
        }
        let last: ModelResult = { ok: false, code: "empty", detail: "empty content", attempt: 1 };
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          const outcome = await once(call, model);
          if (outcome.kind === "ok") {
            return { ok: true, json: outcome.json, model, attempt };
          }
          if (outcome.kind === "timeout") {
            return { ok: false, code: "timeout", detail: "request timed out", attempt };
          }
          if (outcome.kind === "transport") {
            return { ok: false, code: "transport", detail: outcome.detail, attempt };
          }
          last = {
            ok: false,
            code: outcome.kind === "empty" ? "empty" : "invalid",
            detail: outcome.kind === "empty" ? "empty content" : outcome.detail,
            attempt,
          };
        }
        return last;
      });
    },
  };
}

function readContent(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return undefined;
  }
  const message = (choices[0] as { message?: { content?: unknown } }).message;
  const content = message?.content;
  if (typeof content === "string") {
    return content;
  }
  return undefined;
}

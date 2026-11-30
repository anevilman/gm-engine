import { matchesJsonSchema } from "./schema.ts";
import type { LmStudioConfig, ModelCall, ModelPort, ModelResult } from "./types.ts";

const DEFAULT_TEMPERATURE = 0.3;
const DEFAULT_MAX_TOKENS = 2000;

export function lmStudioConfig(env: Record<string, string | undefined>): LmStudioConfig {
  const raw = env["LMSTUDIO_URL"]?.trim() || "http://127.0.0.1:1234";
  const timeout = Number(env["LMSTUDIO_TIMEOUT_MS"] ?? "120000");
  const model = env["LMSTUDIO_MODEL"]?.trim();
  return {
    baseUrl: raw.replace(/\/+$/, ""),
    ...(model ? { model } : {}),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 120000,
    apiKey: "lm-studio",
  };
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/**
 * OpenAI-compatible chat completions on LM Studio.
 * Retries once on empty or schema-invalid content. Does not retry a timeout.
 * Calls on one adapter run one at a time. Never loads or switches models.
 */
export function createLmStudioPort(config: LmStudioConfig, fetchImpl: FetchLike = fetch): ModelPort {
  let tail: Promise<void> = Promise.resolve();
  let resolvedModel: string | undefined = config.model;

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
    const response = await fetchImpl(`${config.baseUrl}/v1/models`, {
      method: "GET",
      headers: { authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`models ${response.status}`);
    }
    const body = (await response.json()) as { data?: { id?: string }[] };
    const id = body.data?.find((row) => typeof row.id === "string" && row.id.length > 0)?.id;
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
          max_tokens: call.maxTokens ?? DEFAULT_MAX_TOKENS,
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

function isTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = (error as { name?: string }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "request failed";
}

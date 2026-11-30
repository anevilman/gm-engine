/** One structured-output call. The system prompt is a message with role `system`. */
export interface ModelCall {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  /** JSON Schema object. The adapter sends it as `response_format.json_schema`. */
  schema: Record<string, unknown>;
  schemaName: string;
  temperature?: number;
  maxTokens?: number;
}

export type ModelFailureCode = "timeout" | "empty" | "invalid" | "transport";

export type ModelResult =
  | { ok: true; json: unknown; model: string; attempt: number }
  | { ok: false; code: ModelFailureCode; detail: string; attempt: number };

/**
 * Local text model. One call at a time per adapter. Returns parsed JSON or a typed failure.
 * Implementations do not load, unload, or switch models.
 */
export interface ModelPort {
  complete(call: ModelCall): Promise<ModelResult>;
}

export interface LmStudioConfig {
  /** No trailing slash. Default `http://127.0.0.1:1234`. */
  baseUrl: string;
  /**
   * When set, sent as `model` and no model list is fetched.
   * When unset, the adapter picks a loaded chat model. See `createLmStudioPort`.
   */
  model?: string;
  /** Request timeout in milliseconds. Default 600000 (`LMSTUDIO_TIMEOUT_MS`). */
  timeoutMs: number;
  /** `max_tokens` on the chat body. Default 10000 (`LMSTUDIO_MAX_TOKENS`). A call `maxTokens` overrides it. */
  maxTokens: number;
  /** Dummy bearer token. LM Studio does not check it. */
  apiKey: string;
}

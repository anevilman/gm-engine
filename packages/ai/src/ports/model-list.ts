import { errorText, isTimeout } from "./fetch-error.ts";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface ListedModel {
  id?: unknown;
  type?: unknown;
  state?: unknown;
}

export type ModelListResult =
  | { status: "ok"; rows: ListedModel[] }
  | { status: "miss"; detail: string }
  | { status: "timeout" };

export async function readModelList(
  fetchImpl: FetchLike,
  baseUrl: string,
  apiKey: string,
  timeoutMs: number,
  path: string,
): Promise<ModelListResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeout(error)) {
      return { status: "timeout" };
    }
    return { status: "miss", detail: errorText(error) };
  }
  if (!response.ok) {
    return { status: "miss", detail: String(response.status) };
  }
  try {
    const body = (await response.json()) as { data?: unknown };
    if (!Array.isArray(body.data)) {
      return { status: "miss", detail: "bad model list" };
    }
    const rows = body.data.filter((row): row is ListedModel => !!row && typeof row === "object");
    return { status: "ok", rows };
  } catch (error) {
    return { status: "miss", detail: errorText(error) };
  }
}

function modelIdOf(row: ListedModel): string | undefined {
  return typeof row.id === "string" && row.id.length > 0 ? row.id : undefined;
}

function isEmbedding(row: ListedModel): boolean {
  return row.type === "embedding" || row.type === "embeddings";
}

/** First loaded `llm` or `vlm`. Embedding rows and anything not loaded are skipped. */
export function firstLoadedChat(rows: readonly ListedModel[]): string | undefined {
  for (const row of rows) {
    const id = modelIdOf(row);
    if (id && row.state === "loaded" && (row.type === "llm" || row.type === "vlm")) {
      return id;
    }
  }
  return undefined;
}

/** First id that is not an embedding. Rows with no type count as chat-capable. */
export function firstChatCapable(rows: readonly ListedModel[]): string | undefined {
  for (const row of rows) {
    const id = modelIdOf(row);
    if (id && !isEmbedding(row)) {
      return id;
    }
  }
  return undefined;
}

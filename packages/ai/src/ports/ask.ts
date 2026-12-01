import type { ModelCall, ModelPort, ModelResult } from "./types.ts";

/** One `complete()` call. A thrown error is a transport failure at attempt 1. */
export async function askModel(port: ModelPort, call: ModelCall): Promise<ModelResult> {
  try {
    return await port.complete(call);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "request failed";
    return { ok: false, code: "transport", detail, attempt: 1 };
  }
}

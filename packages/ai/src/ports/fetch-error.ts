export function timeoutError(): Error {
  const error = new Error("timed out");
  error.name = "TimeoutError";
  return error;
}

export function isTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = (error as { name?: string }).name;
  return name === "TimeoutError" || name === "AbortError";
}

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "request failed";
}

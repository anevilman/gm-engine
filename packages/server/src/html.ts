/** @types/bun types `.html` imports as HTMLBundle even with `{ type: "text" }`. */
export function importedText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  throw new Error("expected a string import");
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderHomepage(template: string, noticeText: string): string {
  return template.replace("{{NOTICE}}", escapeHtml(noticeText));
}

export function publicUrl(bindHost: string, port: number): string {
  const host = bindHost === "0.0.0.0" ? "127.0.0.1" : bindHost;
  return `http://${host}:${port}`;
}

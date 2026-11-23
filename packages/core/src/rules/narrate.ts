/** Fill `{name}` and `{value}` in a line supplied by hook data. */
export function narration(template: unknown, name: string, value?: number): string | undefined {
  if (typeof template !== "string" || template.length === 0) {
    return undefined;
  }
  let text = template.replaceAll("{name}", name);
  if (value !== undefined) {
    text = text.replaceAll("{value}", String(value));
  }
  return text;
}

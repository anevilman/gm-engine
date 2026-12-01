/**
 * Compact YAML shared by the linking pass and the detail pass.
 * Quoting is part of the prompt the model sees. Keep it byte-compatible.
 */

/** Prompt keys. Commas and apostrophes are quoted, matching the hand-tuned prompts. */
export function yamlScalar(value: string): string {
  if (value === "" || /[:#\n[\]{}&*!|>'"%@`,]/.test(value) || value !== value.trim()) {
    return JSON.stringify(value);
  }
  return value;
}

/** Names and descriptions. Commas and apostrophes stay plain. A colon or quote is quoted. */
export function yamlText(value: string): string {
  if (value === "" || value !== value.trim() || /[\n:#[\]{}&*!|>"'%@`]/.test(value) || /^[-?]/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

/** A YAML list item. The first field sits on the dash line. The rest indent under it. */
export function renderFields(fields: readonly string[], dashIndent: number): string[] {
  const dash = " ".repeat(dashIndent);
  const field = " ".repeat(dashIndent + 2);
  return fields.map((line, index) => (index === 0 ? `${dash}- ${line}` : `${field}${line}`));
}

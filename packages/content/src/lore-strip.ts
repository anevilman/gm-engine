const DROP_KEYS = new Set(["publicNotes", "blurb", "description", "img"]);

/**
 * Drop Reserved Material flavor fields from a Foundry-shaped document.
 * Mechanical numbers and names are left in place; M4 will refine keep/drop lists.
 */
export function loreStrip(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(loreStrip);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (DROP_KEYS.has(key)) {
        continue;
      }
      out[key] = loreStrip(child);
    }
    return out;
  }
  return value;
}

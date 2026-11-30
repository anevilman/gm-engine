/**
 * Stat-like numbers in narrative text. One list, used by notes edits (warnings)
 * and the detail pass (a hit is a failed try). Patterns are data: HP/AC/DC,
 * damage, level, dice, and to-hit. The engine never trusts these numbers.
 */
export const STAT_NOTE_PATTERNS: readonly { name: string; source: string; flags: string }[] = [
  { name: "stat-label", source: String.raw`\b(?:hp|ac|dc)\s*\d+`, flags: "gi" },
  { name: "stat-suffix", source: String.raw`\d+\s*(?:hp|ac|dc)\b`, flags: "gi" },
  { name: "damage", source: String.raw`\d+\s*damage\b`, flags: "gi" },
  { name: "level", source: String.raw`\blevel\s+\d+\b`, flags: "gi" },
  { name: "dice", source: String.raw`\b\d+d\d+\b`, flags: "gi" },
  { name: "to-hit", source: String.raw`[+-]\d+\s*to\s+hit\b`, flags: "gi" },
];

export function notesLint(text: string): string[] {
  const hits: string[] = [];
  for (const pattern of STAT_NOTE_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags);
    const matches = text.match(re);
    if (!matches) {
      continue;
    }
    for (const match of matches) {
      hits.push(`notes contain a stat-like number: "${match}"`);
    }
  }
  return hits;
}

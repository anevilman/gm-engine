import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export type DenylistHit = {
  file: string;
  term: string;
  line: number;
};

export type DenylistReport = {
  ok: boolean;
  hits: DenylistHit[];
};

export function parseTermFile(text: string): string[] {
  const terms: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (line.length > 0) {
      terms.push(line);
    }
  }
  return terms;
}

/** Allowlist lines: `term<TAB>reason` or `term | reason`. */
export function parseAllowlist(text: string): Map<string, string> {
  const allow = new Map<string, string>();
  for (const termLine of parseTermFile(text)) {
    const tab = termLine.indexOf("\t");
    const pipe = termLine.indexOf(" | ");
    let term: string;
    let reason: string;
    if (tab >= 0) {
      term = termLine.slice(0, tab).trim();
      reason = termLine.slice(tab + 1).trim();
    } else if (pipe >= 0) {
      term = termLine.slice(0, pipe).trim();
      reason = termLine.slice(pipe + 3).trim();
    } else {
      term = termLine;
      reason = "allow-listed";
    }
    if (term.length > 0) {
      allow.set(term.toLowerCase(), reason.length > 0 ? reason : "allow-listed");
    }
  }
  return allow;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findHitsInText(
  text: string,
  terms: readonly string[],
  allow: ReadonlyMap<string, string>,
): Omit<DenylistHit, "file">[] {
  const hits: Omit<DenylistHit, "file">[] = [];
  const lines = text.split(/\r?\n/);
  for (const term of terms) {
    if (allow.has(term.toLowerCase())) {
      continue;
    }
    const pattern = new RegExp(`\\b${escapeRegExp(term)}\\b`, "i");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line !== undefined && pattern.test(line)) {
        hits.push({ term, line: i + 1 });
      }
    }
  }
  return hits;
}

function walkFiles(dir: string, acc: string[]): void {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, acc);
    } else if (entry !== ".gitkeep") {
      acc.push(full);
    }
  }
}

export function checkDenylist(opts: {
  dataDir: string;
  extraDirs?: readonly string[];
  denylistText: string;
  allowlistText: string;
}): DenylistReport {
  const terms = parseTermFile(opts.denylistText);
  const allow = parseAllowlist(opts.allowlistText);
  const files: string[] = [];
  walkFiles(opts.dataDir, files);
  for (const dir of opts.extraDirs ?? []) {
    if (existsSync(dir)) {
      walkFiles(dir, files);
    }
  }
  const hits: DenylistHit[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const hit of findHitsInText(text, terms, allow)) {
      hits.push({ file, term: hit.term, line: hit.line });
    }
  }
  return { ok: hits.length === 0, hits };
}

export function checkDenylistPaths(opts: {
  dataDir: string;
  extraDirs?: readonly string[];
  denylistPath: string;
  allowlistPath: string;
}): DenylistReport {
  const denylistText = existsSync(opts.denylistPath) ? readFileSync(opts.denylistPath, "utf8") : "";
  const allowlistText = existsSync(opts.allowlistPath) ? readFileSync(opts.allowlistPath, "utf8") : "";
  return checkDenylist({
    dataDir: opts.dataDir,
    ...(opts.extraDirs ? { extraDirs: opts.extraDirs } : {}),
    denylistText,
    allowlistText,
  });
}

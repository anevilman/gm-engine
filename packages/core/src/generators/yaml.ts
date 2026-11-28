/** A YAML value tagged with the source line it started on (1-based). */
export type YamlLoc =
  | { t: "scalar"; value: unknown; line: number }
  | { t: "map"; entries: { key: string; line: number; value: YamlLoc }[]; line: number }
  | { t: "list"; items: YamlLoc[]; line: number };

export type YamlParse = { ok: true; doc: YamlLoc } | { ok: false; line: number; detail: string };

interface RawLine {
  n: number;
  indent: number;
  text: string;
}

function stripComment(input: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#") {
      return input.slice(0, i);
    }
  }
  return input;
}

function linesOf(text: string): RawLine[] {
  const out: RawLine[] = [];
  const rows = text.split(/\r?\n/);
  for (let i = 0; i < rows.length; i += 1) {
    const stripped = stripComment(rows[i] ?? "").replace(/\s+$/, "");
    if (stripped.trim().length === 0) {
      continue;
    }
    const indent = stripped.match(/^ */)?.[0].length ?? 0;
    out.push({ n: i + 1, indent, text: stripped.trim() });
  }
  return out;
}

function unquote(raw: string, line: number): { ok: true; value: string } | { ok: false; line: number; detail: string } {
  if (raw.length < 2) {
    return { ok: false, line, detail: "unterminated string" };
  }
  const quote = raw[0];
  if ((quote !== '"' && quote !== "'") || raw[raw.length - 1] !== quote) {
    return { ok: false, line, detail: "unterminated string" };
  }
  let value = "";
  for (let i = 1; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length - 1) {
      const next = raw[i + 1];
      if (next === "n") {
        value += "\n";
      } else if (next === "t") {
        value += "\t";
      } else {
        value += next ?? "";
      }
      i += 1;
      continue;
    }
    value += ch ?? "";
  }
  return { ok: true, value };
}

function parseScalar(raw: string, line: number): { ok: true; value: unknown } | { ok: false; line: number; detail: string } {
  const text = raw.trim();
  if (text === "") {
    return { ok: true, value: "" };
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    const quoted = unquote(text, line);
    if (!quoted.ok) {
      return quoted;
    }
    return { ok: true, value: quoted.value };
  }
  if (/^-?\d+$/.test(text)) {
    return { ok: true, value: Number(text) };
  }
  if (text === "true") {
    return { ok: true, value: true };
  }
  if (text === "false") {
    return { ok: true, value: false };
  }
  if (text === "null" || text === "~") {
    return { ok: true, value: null };
  }
  return { ok: true, value: text };
}

function parseFlow(raw: string, line: number): { ok: true; value: unknown[] } | { ok: false; line: number; detail: string } {
  const text = raw.trim();
  if (!text.startsWith("[") || !text.endsWith("]")) {
    return { ok: false, line, detail: "flow sequence must be on one line" };
  }
  const body = text.slice(1, -1).trim();
  if (body.length === 0) {
    return { ok: true, value: [] };
  }
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      current += ch ?? "";
      if (ch === "\\") {
        current += body[i + 1] ?? "";
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch ?? "";
  }
  if (quote) {
    return { ok: false, line, detail: "unterminated string" };
  }
  parts.push(current.trim());
  const value: unknown[] = [];
  for (const part of parts) {
    if (part.length === 0) {
      return { ok: false, line, detail: "empty flow item" };
    }
    const scalar = parseScalar(part, line);
    if (!scalar.ok) {
      return scalar;
    }
    value.push(scalar.value);
  }
  return { ok: true, value };
}

function splitKey(text: string): { key: string; rest: string } | null {
  const match = text.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
  if (!match) {
    return null;
  }
  return { key: match[1] ?? "", rest: match[2] ?? "" };
}

interface Walk {
  i: number;
}

function fail(line: number, detail: string): { ok: false; line: number; detail: string } {
  return { ok: false, line, detail };
}

function parseBlock(
  rows: RawLine[],
  walk: Walk,
  indent: number,
): { ok: true; value: YamlLoc } | { ok: false; line: number; detail: string } {
  const first = rows[walk.i];
  if (!first || first.indent < indent) {
    return fail(first?.n ?? 1, "expected a value");
  }
  if (first.text.startsWith("- ") || first.text === "-") {
    return parseList(rows, walk, first.indent);
  }
  return parseMap(rows, walk, first.indent);
}

function parseMap(
  rows: RawLine[],
  walk: Walk,
  indent: number,
): { ok: true; value: YamlLoc } | { ok: false; line: number; detail: string } {
  const start = rows[walk.i];
  if (!start) {
    return fail(1, "expected a map");
  }
  const entries: { key: string; line: number; value: YamlLoc }[] = [];
  while (walk.i < rows.length) {
    const row = rows[walk.i];
    if (!row || row.indent < indent) {
      break;
    }
    if (row.indent > indent) {
      return fail(row.n, "unexpected indent");
    }
    if (row.text.startsWith("- ") || row.text === "-") {
      break;
    }
    const split = splitKey(row.text);
    if (!split) {
      return fail(row.n, `expected key: value, got ${row.text}`);
    }
    walk.i += 1;
    let value: YamlLoc;
    if (split.rest.length === 0) {
      const next = rows[walk.i];
      if (!next || next.indent <= indent) {
        value = { t: "scalar", value: null, line: row.n };
      } else {
        const nested = parseBlock(rows, walk, next.indent);
        if (!nested.ok) {
          return nested;
        }
        value = nested.value;
      }
    } else if (split.rest.startsWith("[")) {
      const flow = parseFlow(split.rest, row.n);
      if (!flow.ok) {
        return flow;
      }
      value = { t: "scalar", value: flow.value, line: row.n };
    } else {
      const scalar = parseScalar(split.rest, row.n);
      if (!scalar.ok) {
        return scalar;
      }
      value = { t: "scalar", value: scalar.value, line: row.n };
    }
    entries.push({ key: split.key, line: row.n, value });
  }
  return { ok: true, value: { t: "map", entries, line: start.n } };
}

function parseList(
  rows: RawLine[],
  walk: Walk,
  indent: number,
): { ok: true; value: YamlLoc } | { ok: false; line: number; detail: string } {
  const start = rows[walk.i];
  if (!start) {
    return fail(1, "expected a list");
  }
  const items: YamlLoc[] = [];
  while (walk.i < rows.length) {
    const row = rows[walk.i];
    if (!row || row.indent < indent) {
      break;
    }
    if (row.indent > indent) {
      return fail(row.n, "unexpected indent");
    }
    if (!row.text.startsWith("- ") && row.text !== "-") {
      break;
    }
    const body = row.text === "-" ? "" : row.text.slice(2).trim();
    walk.i += 1;
    if (body.length === 0) {
      const next = rows[walk.i];
      if (!next || next.indent <= indent) {
        items.push({ t: "scalar", value: null, line: row.n });
        continue;
      }
      const nested = parseBlock(rows, walk, next.indent);
      if (!nested.ok) {
        return nested;
      }
      items.push(nested.value);
      continue;
    }
    const inline = splitKey(body);
    if (inline) {
      const mapEntries: { key: string; line: number; value: YamlLoc }[] = [];
      let firstValue: YamlLoc;
      if (inline.rest.length === 0) {
        const next = rows[walk.i];
        if (!next || next.indent <= indent) {
          firstValue = { t: "scalar", value: null, line: row.n };
        } else {
          const nested = parseBlock(rows, walk, next.indent);
          if (!nested.ok) {
            return nested;
          }
          firstValue = nested.value;
        }
      } else if (inline.rest.startsWith("[")) {
        const flow = parseFlow(inline.rest, row.n);
        if (!flow.ok) {
          return flow;
        }
        firstValue = { t: "scalar", value: flow.value, line: row.n };
      } else {
        const scalar = parseScalar(inline.rest, row.n);
        if (!scalar.ok) {
          return scalar;
        }
        firstValue = { t: "scalar", value: scalar.value, line: row.n };
      }
      mapEntries.push({ key: inline.key, line: row.n, value: firstValue });
      while (walk.i < rows.length) {
        const more = rows[walk.i];
        if (!more || more.indent <= indent) {
          break;
        }
        if (more.text.startsWith("- ") || more.text === "-") {
          break;
        }
        const key = splitKey(more.text);
        if (!key) {
          return fail(more.n, `expected key: value, got ${more.text}`);
        }
        const keyIndent = more.indent;
        walk.i += 1;
        let keyValue: YamlLoc;
        if (key.rest.length === 0) {
          const next = rows[walk.i];
          if (!next || next.indent <= keyIndent) {
            keyValue = { t: "scalar", value: null, line: more.n };
          } else {
            const nested = parseBlock(rows, walk, next.indent);
            if (!nested.ok) {
              return nested;
            }
            keyValue = nested.value;
          }
        } else if (key.rest.startsWith("[")) {
          const flow = parseFlow(key.rest, more.n);
          if (!flow.ok) {
            return flow;
          }
          keyValue = { t: "scalar", value: flow.value, line: more.n };
        } else {
          const scalar = parseScalar(key.rest, more.n);
          if (!scalar.ok) {
            return scalar;
          }
          keyValue = { t: "scalar", value: scalar.value, line: more.n };
        }
        mapEntries.push({ key: key.key, line: more.n, value: keyValue });
      }
      items.push({ t: "map", entries: mapEntries, line: row.n });
      continue;
    }
    if (body.startsWith("[")) {
      const flow = parseFlow(body, row.n);
      if (!flow.ok) {
        return flow;
      }
      items.push({ t: "scalar", value: flow.value, line: row.n });
      continue;
    }
    const scalar = parseScalar(body, row.n);
    if (!scalar.ok) {
      return scalar;
    }
    items.push({ t: "scalar", value: scalar.value, line: row.n });
  }
  return { ok: true, value: { t: "list", items, line: start.n } };
}

/** Parse the generator YAML subset. Errors carry a 1-based line. */
export function parseYaml(text: string): YamlParse {
  const rows = linesOf(text);
  if (rows.length === 0) {
    return { ok: false, line: 1, detail: "empty generator document" };
  }
  const walk: Walk = { i: 0 };
  const parsed = parseBlock(rows, walk, rows[0]?.indent ?? 0);
  if (!parsed.ok) {
    return parsed;
  }
  if (walk.i < rows.length) {
    const extra = rows[walk.i];
    return fail(extra?.n ?? 1, "unexpected trailing content");
  }
  return { ok: true, doc: parsed.value };
}

import {
  collidingNames,
  narrativeLocks,
  notesLint,
  skipReason,
  skippedNarrativeFields,
  type Command,
  type DetailFailure,
  type WorldState,
} from "@gm-engine/core";
import { matchesJsonSchema } from "../ports/schema.ts";
import type { ModelCall, ModelPort, ModelResult } from "../ports/types.ts";
import {
  ANCESTOR_TOKEN_BUDGET,
  DETAIL_DESCRIPTION_MAX,
  DETAIL_NAME_MAX,
  DETAIL_NAME_RETRY,
  SIBLING_TOKEN_BUDGET,
  detailMessages,
  detailSchema,
} from "./prompt.ts";

export interface DetailItemStatus {
  running: boolean;
  id: string;
  ok?: boolean;
  error?: string;
  name?: string;
  description?: string;
}

export type DetailApply = (command: Command) => { ok: true; state: WorldState } | { ok: false; detail: string };

/**
 * Fill one map or non-activity entity.
 * The decision is a `fillDetails` command. This function calls the port; fold and rewind do not.
 *
 * The item calls `complete()` at most twice. `complete()` retries once on empty
 * or invalid content and does not retry a timeout or a transport failure, so one
 * item sends at most four model requests. That cap stays.
 * A stat-like number or a blank or id-like name is a failed try. The try after an
 * id-like name says the name must be a short proper noun, never an id.
 * A name collision is retried once with those names added to `taken_names`.
 * A second collision leaves the name blank and sets `flag: "nameCollision"`.
 * The pass does not invent a name in code and does not truncate a description.
 * GM-written and pinned fields are skipped and noted. A non-blank generated name
 * on an item that has not been detailed stays, and only the description is filled.
 * An item that already has a detail record is re-rolled: an AI name and description
 * may be replaced. That item's own name is not a taken name.
 */
export async function runDetailItem(args: {
  state: WorldState;
  id: string;
  port: ModelPort;
  apply: DetailApply;
  onProgress?: (status: DetailItemStatus) => void;
  /** Test hook. The server uses `ANCESTOR_TOKEN_BUDGET`. */
  ancestorTokenBudget?: number;
  /** Test hook. The server uses `SIBLING_TOKEN_BUDGET`. */
  siblingTokenBudget?: number;
}): Promise<{ state: WorldState; ok: boolean; error?: string; name?: string; description?: string }> {
  const id = args.id;
  const emit = (status: DetailItemStatus) => {
    args.onProgress?.(status);
  };
  const note = (error: string | undefined) => {
    emit({ running: true, id, ...(error ? { error } : {}) });
  };
  const finish = (
    state: WorldState,
    ok: boolean,
    error?: string,
  ): { state: WorldState; ok: boolean; error?: string; name?: string; description?: string } => {
    const summary = ok ? writtenSummary(state, id) : {};
    emit({ running: false, id, ok, ...(error ? { error } : {}), ...summary });
    return { state, ok, ...(error ? { error } : {}), ...summary };
  };

  const locks = narrativeLocks(args.state, id);
  if (!locks) {
    return finish(args.state, false, `unknown id ${id}`);
  }
  note(undefined);
  const filled = await fillItem(args.state, id, args.port, args.apply, note, args.ancestorTokenBudget ?? ANCESTOR_TOKEN_BUDGET, args.siblingTokenBudget ?? SIBLING_TOKEN_BUDGET);
  if (filled.unresolved) {
    return finish(filled.state, false, filled.unresolved);
  }
  return finish(filled.state, true);
}

async function fillItem(
  state: WorldState,
  id: string,
  port: ModelPort,
  apply: DetailApply,
  note: (detail: string | undefined) => void,
  ancestorBudget: number,
  siblingBudget: number,
): Promise<{ state: WorldState; unresolved?: string }> {
  const locks = narrativeLocks(state, id);
  if (!locks) {
    return { state, unresolved: `unknown id ${id}` };
  }
  const nameOpen = locks.name === "open";
  const descriptionOpen = locks.description === "open";
  const skipped = skippedNarrativeFields(locks);
  if (!nameOpen && !descriptionOpen) {
    const applied = apply(commandFor(id, { reason: skipReason(locks), attempt: 1, skipped }));
    if (!applied.ok) {
      return fail(state, applied.detail);
    }
    note(undefined);
    return { state: applied.state };
  }

  const schema = detailSchema({ name: nameOpen, description: descriptionOpen });
  const failures: DetailFailure[] = [];
  let extraTaken: string[] | undefined;
  let nameNote = false;
  let collision:
    | { description?: string; model: string; attempt: number }
    | undefined;
  let live = "detail pass failed";

  for (let tryN = 1; tryN <= 2; tryN += 1) {
    const call: ModelCall = {
      messages: detailMessages(state, id, ancestorBudget, {
        siblingBudget,
        ...(extraTaken ? { extraTaken } : {}),
        ...(nameNote ? { nameNote: true } : {}),
      }),
      schema,
      schemaName: "detail",
      temperature: 0.3,
    };
    const result = await ask(port, call);
    if (!result.ok) {
      failures.push({ attempt: tryN, kind: result.code });
      live = `${result.code}: ${result.detail}`;
      note(live);
      continue;
    }
    const parsed = readDetail(result.json, schema, { name: nameOpen, description: descriptionOpen });
    if (!parsed) {
      failures.push({ attempt: tryN, kind: "invalid" });
      live = "invalid: response did not match the schema";
      note(live);
      continue;
    }
    if (parsed.name !== undefined && rejectedName(state, parsed.name)) {
      failures.push({ attempt: tryN, kind: "name" });
      nameNote = true;
      live = `name: ${DETAIL_NAME_RETRY}`;
      note(live);
      continue;
    }
    const lint = notesLint([parsed.name, parsed.description].filter((part): part is string => part !== undefined).join("\n"));
    if (lint.length > 0) {
      failures.push({ attempt: tryN, kind: "lint" });
      live = `lint: ${lint[0]}`;
      note(live);
      continue;
    }
    if (parsed.name !== undefined && collidingNames(state, id, parsed.name).length > 0) {
      failures.push({ attempt: tryN, kind: "collision" });
      extraTaken = collidingNames(state, id, parsed.name);
      collision = {
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        model: result.model,
        attempt: Math.max(tryN, result.attempt),
      };
      live = `collision: ${parsed.name}`;
      note(live);
      continue;
    }
    const applied = apply(
      commandFor(id, {
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.description !== undefined ? { description: parsed.description } : {}),
        reason: "detail pass",
        model: result.model,
        attempt: Math.max(tryN, result.attempt),
        failures,
        skipped,
      }),
    );
    if (!applied.ok) {
      return fail(state, applied.detail);
    }
    note(undefined);
    return { state: applied.state };
  }

  if (collision) {
    const applied = apply(
      commandFor(id, {
        ...(descriptionOpen && collision.description !== undefined ? { description: collision.description } : {}),
        reason: "name left blank after a collision",
        model: collision.model,
        attempt: collision.attempt,
        failures,
        flag: "nameCollision",
        skipped,
      }),
    );
    if (!applied.ok) {
      return fail(state, applied.detail);
    }
    note(undefined);
    return { state: applied.state };
  }

  const applied = apply(commandFor(id, { reason: "detail pass failed", attempt: 2, failures, skipped }));
  if (!applied.ok) {
    return fail(state, applied.detail);
  }
  note(live);
  return { state: applied.state, unresolved: live };
}

function commandFor(
  id: string,
  fields: {
    name?: string;
    description?: string;
    reason: string;
    model?: string;
    attempt?: number;
    failures?: DetailFailure[];
    flag?: "nameCollision";
    skipped?: ("name" | "description")[];
  },
): Command {
  return {
    kind: "fillDetails",
    id,
    reason: fields.reason,
    ...(fields.name !== undefined ? { name: fields.name } : {}),
    ...(fields.description !== undefined ? { description: fields.description } : {}),
    ...(fields.model ? { model: fields.model } : {}),
    ...(fields.attempt !== undefined ? { attempt: fields.attempt } : {}),
    ...(fields.failures && fields.failures.length > 0
      ? { failures: fields.failures.map((row) => ({ attempt: row.attempt, kind: row.kind })) }
      : {}),
    ...(fields.flag ? { flag: fields.flag } : {}),
    ...(fields.skipped && fields.skipped.length > 0 ? { skipped: [...fields.skipped] } : {}),
  };
}

function readDetail(
  json: unknown,
  schema: Record<string, unknown>,
  which: { name: boolean; description: boolean },
): { name?: string; description?: string } | undefined {
  if (!matchesJsonSchema(schema, json) || !json || typeof json !== "object") {
    return undefined;
  }
  const record = json as { name?: unknown; description?: unknown };
  let name: string | undefined;
  if (which.name) {
    if (typeof record.name !== "string") {
      return undefined;
    }
    name = record.name.trim();
    if (name.length > DETAIL_NAME_MAX) {
      return undefined;
    }
  }
  let description: string | undefined;
  if (which.description) {
    if (typeof record.description !== "string" || record.description.length > DETAIL_DESCRIPTION_MAX) {
      return undefined;
    }
    if (record.description.trim().length === 0) {
      return undefined;
    }
    description = record.description;
  }
  if (name === undefined && description === undefined) {
    return undefined;
  }
  return { ...(name !== undefined ? { name } : {}), ...(description !== undefined ? { description } : {}) };
}

/** Blank, an id prefix, or any campaign id (equal, or contained in the name). */
function rejectedName(state: WorldState, name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes("map_") || lower.includes("ent_")) {
    return true;
  }
  const ids = [...Object.keys(state.maps), ...Object.keys(state.entities)];
  for (const id of ids) {
    if (id.length === 0) {
      continue;
    }
    if (lower === id.toLowerCase() || trimmed.includes(id)) {
      return true;
    }
  }
  return false;
}

function writtenSummary(state: WorldState, id: string): { name?: string; description?: string } {
  const record = state.maps[id] ?? state.entities[id];
  const name = record?.name.trim() ?? "";
  const description = record?.description ?? "";
  return {
    ...(name ? { name } : {}),
    ...(description.trim().length > 0 ? { description } : {}),
  };
}

async function ask(port: ModelPort, call: ModelCall): Promise<ModelResult> {
  try {
    return await port.complete(call);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "request failed";
    return { ok: false, code: "transport", detail, attempt: 1 };
  }
}

function fail(state: WorldState, detail: string): { state: WorldState; unresolved: string } {
  return { state, unresolved: detail };
}

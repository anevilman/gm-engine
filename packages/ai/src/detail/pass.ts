import {
  collidingNames,
  descriptionExtends,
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
import { detailOrder } from "./order.ts";
import { ANCESTOR_TOKEN_BUDGET, DETAIL_DESCRIPTION_MAX, DETAIL_NAME_MAX, detailMessages, detailSchema, withAvoid } from "./prompt.ts";

export interface DetailProgress {
  running: boolean;
  done: number;
  total: number;
  error?: string;
}

export type DetailApply = (command: Command) => { ok: true; state: WorldState } | { ok: false; detail: string };

/**
 * Fill blank names and descriptions top-down.
 * Decisions are `fillDetails` commands. This function calls the port; fold and rewind do not.
 *
 * Each item calls `complete()` at most twice. `complete()` retries once on empty
 * or invalid content and does not retry a timeout or a transport failure, so one
 * item sends at most four model requests. That cap stays.
 * A stat-like number, a description that drops existing text, or a name collision
 * is a failed try. A collision is retried once with those names listed under `avoid`.
 * A second collision leaves the name blank and sets `flag: "nameCollision"`.
 * The pass does not invent a name in code.
 * `progress.error` is set while a try is unresolved and clears when the item resolves.
 * An earlier item that is still unresolved keeps its error.
 */
export async function runDetailPass(args: {
  state: WorldState;
  port: ModelPort;
  apply: DetailApply;
  onProgress?: (progress: DetailProgress) => void;
  /** Test hook. The server uses `ANCESTOR_TOKEN_BUDGET`. */
  ancestorTokenBudget?: number;
}): Promise<{ state: WorldState; error?: string }> {
  let state = args.state;
  let unresolved: string | undefined;
  let current: string | undefined;
  const ids = detailOrder(state);
  const total = ids.length;
  let done = 0;
  const budget = args.ancestorTokenBudget ?? ANCESTOR_TOKEN_BUDGET;
  const emit = (running: boolean) => {
    const error = unresolved ?? current;
    args.onProgress?.({ running, done, total, ...(error ? { error } : {}) });
  };
  const note = (detail: string | undefined) => {
    current = detail;
    emit(true);
  };
  emit(true);

  for (const id of ids) {
    const step = await fillItem(state, id, args.port, args.apply, note, budget);
    state = step.state;
    if (step.unresolved) {
      unresolved = step.unresolved;
    }
    current = undefined;
    done += 1;
    emit(true);
  }

  emit(false);
  return unresolved ? { state, error: unresolved } : { state };
}

async function fillItem(
  state: WorldState,
  id: string,
  port: ModelPort,
  apply: DetailApply,
  note: (detail: string | undefined) => void,
  budget: number,
): Promise<{ state: WorldState; unresolved?: string }> {
  const locks = narrativeLocks(state, id);
  if (!locks) {
    return { state };
  }
  const nameOpen = locks.name === "open";
  const descriptionOpen = locks.description === "open";
  const skipped = skippedNarrativeFields(locks);
  if (!nameOpen && !descriptionOpen) {
    const applied = apply(commandFor(id, { reason: skipReason(locks), attempt: 1, skipped }));
    if (!applied.ok) {
      return fail(state, applied.detail, note);
    }
    note(undefined);
    return { state: applied.state };
  }

  const schema = detailSchema({ name: nameOpen, description: descriptionOpen });
  const base = detailMessages(state, id, budget);
  const failures: DetailFailure[] = [];
  let avoid: string[] | undefined;
  let collision:
    | { description?: string; model: string; attempt: number }
    | undefined;
  let live = "detail pass failed";

  for (let tryN = 1; tryN <= 2; tryN += 1) {
    const call: ModelCall = {
      messages: avoid ? withAvoid(base, avoid) : base,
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
    const lint = notesLint([parsed.name, parsed.description].filter((part): part is string => part !== undefined).join("\n"));
    if (lint.length > 0) {
      failures.push({ attempt: tryN, kind: "lint" });
      live = `lint: ${lint[0]}`;
      note(live);
      continue;
    }
    const previous = descriptionOf(state, id);
    if (parsed.description !== undefined && !descriptionExtends(previous, parsed.description)) {
      failures.push({ attempt: tryN, kind: "contradiction" });
      live = "contradiction: description rewrites existing text";
      note(live);
      continue;
    }
    if (parsed.name !== undefined && collidingNames(state, id, parsed.name).length > 0) {
      failures.push({ attempt: tryN, kind: "collision" });
      avoid = collidingNames(state, id, parsed.name);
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
      return fail(state, applied.detail, note);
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
      return fail(state, applied.detail, note);
    }
    note(undefined);
    return { state: applied.state };
  }

  const applied = apply(commandFor(id, { reason: "detail pass failed", attempt: 2, failures, skipped }));
  if (!applied.ok) {
    return fail(state, applied.detail, note);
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
    if (name.length < 1 || name.length > DETAIL_NAME_MAX) {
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

function descriptionOf(state: WorldState, id: string): string {
  return state.maps[id]?.description ?? state.entities[id]?.description ?? "";
}

async function ask(port: ModelPort, call: ModelCall): Promise<ModelResult> {
  try {
    return await port.complete(call);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "request failed";
    return { ok: false, code: "transport", detail, attempt: 1 };
  }
}

function fail(
  state: WorldState,
  detail: string,
  note: (detail: string | undefined) => void,
): { state: WorldState; unresolved: string } {
  note(detail);
  return { state, unresolved: detail };
}

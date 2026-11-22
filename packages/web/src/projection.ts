import type { Entity, WireEvent, WorldState } from "./model.ts";

export type WhyMod = { slug: string; value: number; source: string };

export type FeedItem = {
  id: string;
  seq: number;
  source: string;
  authority: string;
  override?: boolean;
} & (
  | { kind: "say"; speaker: string; text: string }
  | { kind: "narrate"; text: string }
  | {
      kind: "roll";
      formula: string;
      faces: number[];
      total: number;
      vs?: string;
      degree?: string;
      damage?: { amount: number; type?: string };
      hp?: { before: number; after: number };
      dies?: boolean;
      why: WhyMod[];
      undo?: boolean;
      label?: string;
    }
  | {
      kind: "decision";
      prompt: string;
      rulesText?: string;
      options: { id: string; label: string }[];
      rootSeq: number;
      decisionId: string;
    }
  | { kind: "system"; text: string }
  | { kind: "reject"; text: string }
);

export type RejectLine = { id: string; text: string };

function nameOf(state: WorldState | null | undefined, id: string | undefined): string {
  if (!id) {
    return "";
  }
  const entity = state?.entities[id];
  return entity?.name ?? id;
}

function payloadOf(event: WireEvent): Record<string, unknown> {
  const payload = event.command.payload;
  if (payload && typeof payload === "object") {
    return payload as Record<string, unknown>;
  }
  return {};
}

function hpChange(event: WireEvent): { before: number; after: number } | undefined {
  for (const patch of event.patches) {
    if (patch.op !== "set" || !patch.path.includes("hp") || !patch.value || typeof patch.value !== "object") {
      continue;
    }
    const after = (patch.value as { current?: number }).current;
    if (typeof after !== "number") {
      continue;
    }
    const inverse = event.inversePatches.find(
      (row) => row.op === "set" && row.path.join(".") === patch.path.join(".") && row.value && typeof row.value === "object",
    );
    const before = inverse ? (inverse.value as { current?: number }).current : undefined;
    if (typeof before === "number") {
      return { before, after };
    }
  }
  return undefined;
}

function rollFrom(event: WireEvent): {
  formula: string;
  faces: number[];
  total: number;
  vs?: string;
  degree?: string;
  why: WhyMod[];
  label?: string;
} | undefined {
  const dice = event.dice?.[0];
  const payload = payloadOf(event);
  const record = (payload["roll"] as typeof dice | undefined) ?? dice;
  if (!record) {
    return undefined;
  }
  const why = (record.modifiers ?? []).map((mod) => ({
    slug: mod.slug,
    value: mod.value,
    source: mod.source ?? mod.slug,
  }));
  const item: {
    formula: string;
    faces: number[];
    total: number;
    vs?: string;
    degree?: string;
    why: WhyMod[];
    label?: string;
  } = {
    formula: record.formula,
    faces: record.faces ?? [],
    total: record.total,
    why,
  };
  if (record.dc !== undefined) {
    item.vs = `DC ${record.dc}`;
  }
  if (record.degree) {
    item.degree = record.degree;
  }
  if (record.label) {
    item.label = record.label;
  }
  return item;
}

const SKIP = new Set([
  "activityAdvanced",
  "activityStarted",
  "stepResolved",
  "stepSkipped",
  "actionSpent",
  "actionsReset",
  "attackCounted",
  "ammoSpent",
  "moved",
  "effectAdded",
  "effectChanged",
  "removeEffect",
  "activityAdjusted",
]);

const CONDITION_SLUGS = new Set(["dying", "wounded", "frightened", "unconscious", "prone", "dead", "off-guard"]);

function conditionLine(event: WireEvent, state: WorldState | null | undefined): string | undefined {
  const type = event.command.type;
  const payload = payloadOf(event);
  if (type === "attributeChanged" || type === "attributeSet") {
    const slug = String(payload["slug"] ?? "");
    if (!CONDITION_SLUGS.has(slug)) {
      return undefined;
    }
    const who = nameOf(state, String(payload["target"] ?? "")) || String(payload["target"] ?? "");
    const to = payload["to"] ?? payload["value"];
    if (to === false || to === 0 || to === undefined) {
      return `${who} loses ${slug}`;
    }
    if (typeof to === "number") {
      return `${who} ${slug} ${to}`;
    }
    return `${who} is ${slug}`;
  }
  if (type === "effectAdded" && payload["reason"] === "startDying") {
    const who = nameOf(state, String(payload["target"] ?? "")) || String(payload["target"] ?? "");
    return `${who} is dying ${String(payload["dying"] ?? "")}`;
  }
  if (type === "knockedOut") {
    const who = nameOf(state, String(payload["target"] ?? "")) || String(payload["target"] ?? "");
    return `${who} is unconscious`;
  }
  return undefined;
}

function systemText(event: WireEvent, state: WorldState | null | undefined): string | undefined {
  const type = event.command.type;
  const payload = payloadOf(event);
  if (type === "turnStarted") {
    return `Turn started: ${nameOf(state, String(payload["actor"] ?? ""))}`;
  }
  if (type === "turnEnded") {
    return `Turn ended: ${nameOf(state, String(payload["actor"] ?? ""))}`;
  }
  if (type === "encounterStarted") {
    const round = payload["round"] ?? 1;
    return `Encounter started · round ${String(round)}`;
  }
  if (type === "encounterEnded") {
    return "Encounter ended";
  }
  if (type === "effectsExpired") {
    return "Effects expired";
  }
  if (type === "initiativeRolled") {
    const roll = rollFrom(event);
    const who = nameOf(state, String(payload["by"] ?? ""));
    if (roll) {
      return `Initiative ${who}: ${roll.formula} [${roll.faces.join(",")}] = ${roll.total}`;
    }
    return `Initiative ${who}`;
  }
  if (type === "leftInitiative") {
    return `${nameOf(state, String(payload["target"] ?? payload["actor"] ?? ""))} leaves initiative`;
  }
  if (type === "decisionRequested") {
    const decision = payload["decision"] as { prompt?: string } | undefined;
    return decision?.prompt ? `Decision: ${decision.prompt}` : "Decision requested";
  }
  return undefined;
}

function badges(event: WireEvent): { source: string; authority: string; override?: boolean } {
  const override = event.source === "ai" && event.authority === "override" ? true : event.authority === "override";
  const out: { source: string; authority: string; override?: boolean } = {
    source: event.source,
    authority: event.authority,
  };
  if (override) {
    out.override = true;
  }
  return out;
}

function groupKey(event: WireEvent): number {
  return event.causedBy ?? event.seq;
}

/**
 * Pure view of the event log as chat-feed items. No rules; it only formats events and pending state.
 */
export function projectFeed(
  events: readonly WireEvent[],
  state?: WorldState | null,
  rejects: readonly RejectLine[] = [],
): FeedItem[] {
  const items: FeedItem[] = [];
  const byGroup = new Map<number, WireEvent[]>();
  for (const event of events) {
    const key = groupKey(event);
    const list = byGroup.get(key);
    if (list) {
      list.push(event);
    } else {
      byGroup.set(key, [event]);
    }
  }
  const groups = [...byGroup.entries()].sort((a, b) => a[0] - b[0]);

  let lastRollId: string | undefined;
  for (const [, group] of groups) {
    const ordered = [...group].sort((a, b) => a.seq - b.seq);
    const chat = ordered.find((event) => event.command.type === "say" || event.command.type === "narrate");
    if (chat && ordered.every((event) => event.command.type === "say" || event.command.type === "narrate" || SKIP.has(event.command.type))) {
      for (const event of ordered) {
        const payload = payloadOf(event);
        const meta = badges(event);
        if (event.command.type === "say") {
          const speakerRaw = payload["speaker"];
          const speaker =
            speakerRaw === "gm" ? "GM" : nameOf(state, typeof speakerRaw === "string" ? speakerRaw : undefined) || "GM";
          items.push({
            id: `e${event.seq}`,
            seq: event.seq,
            kind: "say",
            speaker,
            text: String(payload["text"] ?? ""),
            ...meta,
          });
        } else if (event.command.type === "narrate") {
          items.push({
            id: `e${event.seq}`,
            seq: event.seq,
            kind: "narrate",
            text: String(payload["text"] ?? ""),
            ...meta,
          });
        }
      }
      continue;
    }
    const attack = ordered.find((event) => event.command.type === "attackRolled" || event.command.type === "saveRolled");
    const standaloneRoll = ordered.find((event) => event.command.type === "roll" || event.command.type === "rolled" || event.command.type === "checkRolled");
    const damageEvent = ordered.find((event) => event.command.type === "damageDealt");
    if (attack || standaloneRoll || (damageEvent && !ordered.some((event) => event.command.type === "initiativeRolled"))) {
      const focus = attack ?? standaloneRoll ?? damageEvent!;
      const roll = rollFrom(focus);
      const damagePayload = damageEvent ? payloadOf(damageEvent) : undefined;
      const hp = damageEvent ? hpChange(damageEvent) : undefined;
      const dies = ordered.some((event) => event.command.type === "died");
      const output = damagePayload?.["output"] as { applied?: number } | undefined;
      const amount =
        typeof output?.applied === "number"
          ? output.applied
          : typeof damagePayload?.["amount"] === "number"
            ? damagePayload["amount"]
            : undefined;
      const dmgType = typeof damagePayload?.["type"] === "string" ? damagePayload["type"] : undefined;
      let vs = roll?.vs;
      if (focus.command.type === "attackRolled" && roll?.vs) {
        vs = roll.vs.replace(/^DC /, "AC ");
      }
      const id = `e${focus.seq}`;
      lastRollId = id;
      const item: FeedItem = {
        id,
        seq: focus.seq,
        kind: "roll",
        formula: roll?.formula ?? (typeof amount === "number" ? String(amount) : ""),
        faces: roll?.faces ?? [],
        total: roll?.total ?? (typeof amount === "number" ? amount : 0),
        why: roll?.why ?? [],
        ...badges(focus),
      };
      if (vs) {
        item.vs = vs;
      }
      if (roll?.degree) {
        item.degree = roll.degree;
      }
      if (roll?.label) {
        item.label = roll.label;
      }
      if (typeof amount === "number") {
        item.damage = dmgType ? { amount, type: dmgType } : { amount };
      }
      if (hp) {
        item.hp = hp;
      }
      if (dies) {
        item.dies = true;
      }
      items.push(item);
      if (dies) {
        const died = ordered.find((event) => event.command.type === "died")!;
        const who = String(payloadOf(died)["target"] ?? payloadOf(died)["actor"] ?? "");
        items.push({
          id: `e${died.seq}-died`,
          seq: died.seq,
          kind: "system",
          text: `${nameOf(state, who) || who} dies`,
          source: died.source,
          authority: died.authority,
        });
      }
      for (const event of ordered) {
        if (event.command.type === "died") {
          continue;
        }
        const extra = conditionLine(event, state);
        if (!extra) {
          continue;
        }
        items.push({
          id: `e${event.seq}-cond`,
          seq: event.seq,
          kind: "system",
          text: extra,
          source: event.source,
          authority: event.authority,
        });
      }
      const ended = ordered.find((event) => event.command.type === "encounterEnded");
      if (ended) {
        items.push({
          id: `e${ended.seq}-end`,
          seq: ended.seq,
          kind: "system",
          text: "Encounter ended",
          source: ended.source,
          authority: ended.authority,
        });
      }
      continue;
    }
    for (const event of ordered) {
      if (SKIP.has(event.command.type)) {
        continue;
      }
      const line = conditionLine(event, state) ?? systemText(event, state);
      if (line === undefined && event.authority !== "override") {
        // Plumbing events (createMap, spawnEntity, ...) live in the log drawer, not the chat.
        continue;
      }
      items.push({
        id: `e${event.seq}`,
        seq: event.seq,
        kind: "system",
        text: line ?? `Override: ${event.command.type}`,
        ...badges(event),
      });
    }
  }

  if (lastRollId) {
    const found = items.find((item) => item.id === lastRollId);
    if (found && found.kind === "roll") {
      found.undo = true;
    }
  }

  const paused = state?.pending?.paused;
  if (paused?.decision) {
    const activity = state?.entities[paused.activityId] as Entity | undefined;
    const rootSeq = typeof activity?.fields["rootSeq"] === "number" ? (activity.fields["rootSeq"] as number) : 0;
    items.push({
      id: `decision-${paused.decision.id}`,
      seq: rootSeq,
      kind: "decision",
      prompt: paused.decision.prompt,
      options: (paused.decision.options ?? []).map((option) => ({ id: option.id, label: option.label })),
      rootSeq,
      decisionId: paused.decision.id,
      source: "engine",
      authority: "engine",
      ...(paused.decision.rulesText ? { rulesText: paused.decision.rulesText } : {}),
    });
  }

  for (const reject of rejects) {
    items.push({
      id: reject.id,
      seq: Number.MAX_SAFE_INTEGER,
      kind: "reject",
      text: reject.text,
      source: "engine",
      authority: "engine",
    });
  }
  return items;
}

import type { CampaignInfo, EffectiveStat, LegalCommand, WireEvent, WorldState } from "./model.ts";

export type CommandResult = {
  ok: boolean;
  events?: WireEvent[];
  state?: WorldState;
  resync?: boolean;
  reason?: string;
  detail?: string;
  warnings?: string[];
  error?: string;
};

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { ok: false, detail: text };
  }
}

export async function api<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, options);
  const body = await readBody(res);
  if (!res.ok) {
    const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const detail = record["detail"] ?? record["error"] ?? record["reason"] ?? `HTTP ${res.status}`;
    const err = new Error(String(detail)) as Error & { result?: CommandResult };
    err.result = body as CommandResult;
    throw err;
  }
  return body as T;
}

export function listCampaigns(): Promise<{ campaigns: CampaignInfo[] }> {
  return api("/api/campaigns");
}

export function createCampaign(name: string): Promise<{ id: string; path: string }> {
  return api("/api/campaigns", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function branchCampaign(id: string): Promise<{ id: string; path: string }> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/branch`, { method: "POST" });
}

export function getState(id: string): Promise<WorldState> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/state`);
}

export type LinkingStatus = { running: boolean; done: number; total: number; error?: string };

export function getLinking(id: string): Promise<LinkingStatus> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/linking`);
}

export type DetailItemStatus = {
  running: boolean;
  id?: string;
  ok?: boolean;
  error?: string;
  name?: string;
  description?: string;
};

export function getDetailItem(id: string): Promise<DetailItemStatus> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/detail-item`);
}

export function getEvents(id: string, after = 0): Promise<{ events: WireEvent[] }> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/events?after=${after}`);
}

export function getLegal(id: string, actor: string): Promise<{ actor: string; commands: LegalCommand[] }> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/legal?actor=${encodeURIComponent(actor)}`);
}

export function getEffective(id: string, entityId: string): Promise<{ entityId: string; stats: Record<string, EffectiveStat> }> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/effective/${encodeURIComponent(entityId)}`);
}

export function getNotice(): Promise<{ text: string }> {
  return api("/api/notice");
}

export type GeneratorListing = { id: string; label: string; license: string };

export function listWorldGenerators(): Promise<{ generators: GeneratorListing[] }> {
  return api("/api/world-generators");
}

export function getGenerator(id: string): Promise<GeneratorListing> {
  return api(`/api/generators/${encodeURIComponent(id)}`);
}

export function postCommand(id: string, envelope: unknown): Promise<CommandResult> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });
}

export function postSlash(id: string, text: string, playerId: string): Promise<CommandResult> {
  return api(`/api/campaigns/${encodeURIComponent(id)}/slash`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, playerId }),
  });
}

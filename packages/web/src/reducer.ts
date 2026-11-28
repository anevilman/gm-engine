import type { Armed, CampaignInfo, Drawer, LegalCommand, Toast, WireEvent, WorldState } from "./model.ts";
import type { RejectLine } from "./projection.ts";

export type ClientState = {
  campaigns: CampaignInfo[];
  campaignId: string | null;
  world: WorldState | null;
  events: WireEvent[];
  selectedId: string | null;
  currentMapId: string;
  legal: LegalCommand[];
  effective: Record<string, { stat: string; base: number; value: number; applied: { slug: string; value: number; from: string }[] }> | null;
  drawer: Drawer;
  mapExpanded: boolean;
  playerId: string;
  toasts: Toast[];
  rejects: RejectLine[];
  armed: Armed;
  notice: string;
  status: string;
  popover: { x: number; y: number; square: { x: number; y: number } } | null;
  strikePick: { weapon: string; target: string; nonlethal?: boolean } | null;
};

export const initialClient: ClientState = {
  campaigns: [],
  campaignId: null,
  world: null,
  events: [],
  selectedId: null,
  currentMapId: "world",
  legal: [],
  effective: null,
  drawer: null,
  mapExpanded: false,
  playerId: "local",
  toasts: [],
  rejects: [],
  armed: null,
  notice: "",
  status: "No campaign open.",
  popover: null,
  strikePick: null,
};

export type ClientAction =
  | { type: "campaigns"; campaigns: CampaignInfo[] }
  | { type: "opened"; id: string; world: WorldState; events: WireEvent[] }
  | { type: "world"; world: WorldState }
  | { type: "events"; events: WireEvent[] }
  | { type: "resync"; world: WorldState; events: WireEvent[] }
  | { type: "select"; id: string | null }
  | { type: "map"; id: string }
  | { type: "legal"; commands: LegalCommand[] }
  | { type: "effective"; stats: ClientState["effective"] }
  | { type: "drawer"; drawer: Drawer }
  | { type: "expanded"; value: boolean }
  | { type: "playerId"; id: string }
  | { type: "toast"; text: string; bad?: boolean }
  | { type: "dismissToast"; id: string }
  | { type: "reject"; text: string }
  | { type: "armed"; armed: Armed }
  | { type: "notice"; text: string }
  | { type: "status"; text: string }
  | { type: "popover"; popover: ClientState["popover"] }
  | { type: "strikePick"; pick: ClientState["strikePick"] };

function ingest(existing: WireEvent[], incoming: WireEvent[]): WireEvent[] {
  const seen = new Set(existing.map((event) => event.seq));
  const next = [...existing];
  for (const event of incoming) {
    if (!seen.has(event.seq)) {
      next.push(event);
      seen.add(event.seq);
    }
  }
  next.sort((a, b) => a.seq - b.seq);
  return next;
}

let toastN = 0;
let rejectN = 0;

function mapAfterWorld(prev: ClientState, world: WorldState): string {
  const next = world.encounter?.mapId;
  const prevEncounter = prev.world?.encounter?.mapId;
  if (next && next !== prevEncounter) {
    return next;
  }
  return prev.currentMapId;
}

export function reduce(state: ClientState, action: ClientAction): ClientState {
  switch (action.type) {
    case "campaigns":
      return { ...state, campaigns: action.campaigns };
    case "opened":
      return {
        ...state,
        campaignId: action.id,
        world: action.world,
        events: ingest([], action.events),
        currentMapId: action.world.encounter?.mapId ?? (action.world.maps[state.currentMapId] ? state.currentMapId : action.world.worldMapId),
        selectedId: null,
        legal: [],
        rejects: [],
        armed: null,
        popover: null,
        status: `Opened ${action.id}`,
      };
    case "world":
      return { ...state, world: action.world, currentMapId: mapAfterWorld(state, action.world) };
    case "events":
      return { ...state, events: ingest(state.events, action.events) };
    case "resync":
      return { ...state, world: action.world, events: ingest([], action.events), currentMapId: mapAfterWorld(state, action.world) };
    case "select":
      return { ...state, selectedId: action.id };
    case "map":
      return { ...state, currentMapId: action.id, popover: null };
    case "legal":
      return { ...state, legal: action.commands };
    case "effective":
      return { ...state, effective: action.stats };
    case "drawer":
      return { ...state, drawer: action.drawer };
    case "expanded":
      return { ...state, mapExpanded: action.value };
    case "playerId":
      return { ...state, playerId: action.id };
    case "toast": {
      toastN += 1;
      return { ...state, toasts: [...state.toasts, { id: `t${toastN}`, text: action.text, bad: action.bad }] };
    }
    case "dismissToast":
      return { ...state, toasts: state.toasts.filter((toast) => toast.id !== action.id) };
    case "reject": {
      rejectN += 1;
      return { ...state, rejects: [...state.rejects, { id: `r${rejectN}`, text: action.text }] };
    }
    case "armed":
      return { ...state, armed: action.armed, popover: null };
    case "notice":
      return { ...state, notice: action.text };
    case "status":
      return { ...state, status: action.text };
    case "popover":
      return { ...state, popover: action.popover };
    case "strikePick":
      return { ...state, strikePick: action.pick };
    default:
      return state;
  }
}

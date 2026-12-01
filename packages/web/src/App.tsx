import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  branchCampaign,
  createCampaign,
  getEffective,
  getEvents,
  getGenerator,
  getLegal,
  getDetailItem,
  getLinking,
  getNotice,
  getState,
  listCampaigns,
  listWorldGenerators,
  postCommand,
  postSlash,
  type CommandResult,
  type GeneratorListing,
  type DetailItemStatus,
  type LinkingStatus,
} from "./api.ts";
import { BottomBar } from "./components/BottomBar.tsx";
import { Chat } from "./components/Chat.tsx";
import { Drawers } from "./components/Drawers.tsx";
import { LeftColumn } from "./components/LeftColumn.tsx";
import { MapPane } from "./components/MapPane.tsx";
import { SelectedPanel } from "./components/SelectedPanel.tsx";
import { WorldPanel } from "./components/WorldPanel.tsx";
import { breadcrumb, currentTurnId } from "./creature.ts";
import type { Drawer, Entity } from "./model.ts";
import { projectFeed } from "./projection.ts";
import {
  goblinCellarCreateMap,
  goblinCellarSpawn,
  goblinCellarStartEncounter,
} from "../../core/src/demos/goblin-cellar-fight.ts";
import {
  fighterSkeletonCreateMap,
  fighterSkeletonSpawn,
  fighterSkeletonStartEncounter,
} from "../../core/src/demos/fighter-skeleton.ts";
import { initialClient, reduce, type ClientState } from "./reducer.ts";
import { openCampaignSocket, type CampaignSocket, type TraceFrame } from "./socket.ts";

let cmdN = 0;
function nextCmdId(): string {
  cmdN += 1;
  return (`c${Date.now().toString(36)}n${cmdN.toString(36)}`).slice(0, 80);
}

function readExpanded(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("gm-engine.mapExpanded") === "1";
  } catch {
    return false;
  }
}

function readDebug(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("gm-engine.debug") === "1";
  } catch {
    return false;
  }
}

export function App(props: { initial?: ClientState } = {}) {
  const [state, dispatch] = useReducer(reduce, props.initial ?? { ...initialClient, mapExpanded: readExpanded() });
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"chat" | "map" | "party">("chat");
  const [worldView, setWorldView] = useState(false);
  const [worldGenerators, setWorldGenerators] = useState<GeneratorListing[]>([]);
  const [generatorLabels, setGeneratorLabels] = useState<Record<string, string>>({});
  const [linking, setLinking] = useState<LinkingStatus | null>(null);
  const [detailItem, setDetailItem] = useState<DetailItemStatus | null>(null);
  const [debug, setDebug] = useState(readDebug);
  const [traces, setTraces] = useState<TraceFrame[]>([]);
  const socket = useRef<CampaignSocket | null>(null);
  const debugRef = useRef(debug);
  debugRef.current = debug;
  const lastSeq = () => state.events.at(-1)?.seq ?? 0;

  function toggleDebug() {
    const next = !debugRef.current;
    debugRef.current = next;
    setDebug(next);
    try {
      localStorage.setItem("gm-engine.debug", next ? "1" : "0");
    } catch {
      // Storage can be unavailable. The toggle still applies to this session.
    }
    socket.current?.send({ type: "debug", enabled: next });
  }

  useEffect(() => {
    if (!worldView) {
      return;
    }
    listWorldGenerators()
      .then((body) => setWorldGenerators(body.generators))
      .catch((err: Error) => fail(err));
  }, [worldView]);

  useEffect(() => {
    if (!worldView || !state.campaignId) {
      return;
    }
    const campaignId = state.campaignId;
    let stop = false;
    function pull() {
      getLinking(campaignId)
        .then((status) => {
          if (!stop) {
            setLinking(status);
          }
        })
        .catch(() => undefined);
      getDetailItem(campaignId)
        .then((status) => {
          if (!stop) {
            setDetailItem(status);
          }
        })
        .catch(() => undefined);
    }
    pull();
    const timer = setInterval(pull, 1000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [worldView, state.campaignId]);

  useEffect(() => {
    listCampaigns()
      .then((body) => dispatch({ type: "campaigns", campaigns: body.campaigns }))
      .catch((err: Error) => dispatch({ type: "toast", text: err.message, bad: true }));
    getNotice()
      .then((body) => dispatch({ type: "notice", text: body.text }))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        dispatch({ type: "drawer", drawer: null });
        dispatch({ type: "popover", popover: null });
      }
    }
    if (typeof window === "undefined") {
      return;
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function open(id: string) {
    socket.current?.close();
    setTraces([]);
    const world = await getState(id);
    const log = await getEvents(id, 0);
    dispatch({ type: "opened", id, world, events: log.events });
    const sock = openCampaignSocket(
      id,
      {
        onEvents: (events) => {
          dispatch({ type: "events", events: events as ClientState["events"] });
          getState(id)
            .then((next) => dispatch({ type: "world", world: next }))
            .catch((err: Error) => dispatch({ type: "toast", text: err.message, bad: true }));
        },
        onResync: () => {
          Promise.all([getState(id), getEvents(id, 0)])
            .then(([next, ev]) => dispatch({ type: "resync", world: next, events: ev.events }))
            .catch((err: Error) => dispatch({ type: "toast", text: err.message, bad: true }));
        },
        onError: (detail) => dispatch({ type: "toast", text: detail, bad: true }),
        onTrace: (trace) => setTraces((prev) => [...prev, trace]),
        onLinking: (status) => setLinking(status),
        onDetailItem: (status) => setDetailItem(status),
      },
      () => lastSeq(),
      () => debugRef.current,
    );
    socket.current = sock;
  }

  const actorId = state.selectedId ?? (state.world ? currentTurnId(state.world) : undefined);

  useEffect(() => {
    if (!state.campaignId || !actorId) {
      dispatch({ type: "legal", commands: [] });
      return;
    }
    getLegal(state.campaignId, actorId)
      .then((body) => dispatch({ type: "legal", commands: body.commands }))
      .catch(() => dispatch({ type: "legal", commands: [] }));
  }, [state.campaignId, actorId, state.world?.version, state.events.length]);

  useEffect(() => {
    if (!state.campaignId || !state.selectedId) {
      dispatch({ type: "effective", stats: null });
      return;
    }
    getEffective(state.campaignId, state.selectedId)
      .then((body) => dispatch({ type: "effective", stats: body.stats }))
      .catch(() => dispatch({ type: "effective", stats: null }));
  }, [state.campaignId, state.selectedId, state.world?.version]);

  function fail(err: unknown, result?: CommandResult) {
    const body = result ?? (err as { result?: CommandResult }).result;
    const text = body?.detail ?? body?.reason ?? (err instanceof Error ? err.message : String(err));
    dispatch({ type: "toast", text, bad: true });
    dispatch({ type: "reject", text: `reject ${text}` });
  }

  async function send(command: Record<string, unknown>, campaignId = state.campaignId): Promise<CommandResult | undefined> {
    if (!campaignId) {
      throw new Error("open a campaign first");
    }
    try {
      const result = await postCommand(campaignId, {
        cmdId: nextCmdId(),
        source: "player",
        actor: { kind: "gm" },
        visibility: "all",
        command,
      });
      if (!result.ok) {
        fail(result.detail, result);
        return result;
      }
      if (result.resync) {
        const [world, log] = await Promise.all([getState(campaignId), getEvents(campaignId, 0)]);
        dispatch({ type: "resync", world, events: log.events });
      } else {
        if (result.state) {
          dispatch({ type: "world", world: result.state });
        }
        if (result.events) {
          dispatch({ type: "events", events: result.events });
        }
      }
      dispatch({ type: "status", text: (result.warnings ?? []).join("; ") || `ok ${String(command["kind"])}` });
      return result;
    } catch (err) {
      fail(err);
      return undefined;
    }
  }

  async function loadGoblinCellarDemo() {
    try {
      const created = await createCampaign("Goblin cellar");
      const list = await listCampaigns();
      dispatch({ type: "campaigns", campaigns: list.campaigns });
      await open(created.id);
      const mapResult = await send(goblinCellarCreateMap(), created.id);
      const cellar = mapResult?.state ? Object.values(mapResult.state.maps).find((map) => map.name === "Cellar" && map.background) : undefined;
      if (!mapResult?.ok || !cellar) {
        return;
      }
      const first = await send(goblinCellarSpawn(cellar.id, 0), created.id);
      const second = await send(goblinCellarSpawn(cellar.id, 1), created.id);
      const a = first?.state ? Object.values(first.state.entities).find((entity) => entity.name === "Goblin A") : undefined;
      const b = second?.state ? Object.values(second.state.entities).find((entity) => entity.name === "Goblin B") : undefined;
      if (!first?.ok || !second?.ok || !a || !b) {
        return;
      }
      await send(goblinCellarStartEncounter(cellar.id, [a.id, b.id]), created.id);
    } catch (err) {
      fail(err);
    }
  }

  async function loadFighterSkeletonDemo() {
    try {
      const created = await createCampaign("Fighter vs skeleton");
      const list = await listCampaigns();
      dispatch({ type: "campaigns", campaigns: list.campaigns });
      await open(created.id);
      const mapResult = await send(fighterSkeletonCreateMap(), created.id);
      const cellar = mapResult?.state ? Object.values(mapResult.state.maps).find((map) => map.name === "Cellar" && map.background) : undefined;
      if (!mapResult?.ok || !cellar) {
        return;
      }
      const names = ["Fighter", "Skeleton", "Goblin A", "Goblin B"] as const;
      const ids: string[] = [];
      for (let index = 0; index < names.length; index += 1) {
        const spawned = await send(fighterSkeletonSpawn(cellar.id, index as 0 | 1 | 2 | 3), created.id);
        const entity = spawned?.state ? Object.values(spawned.state.entities).find((row) => row.name === names[index]) : undefined;
        if (!spawned?.ok || !entity) {
          return;
        }
        ids.push(entity.id);
      }
      await send(fighterSkeletonStartEncounter(cellar.id, ids), created.id);
    } catch (err) {
      fail(err);
    }
  }

  const items = useMemo(
    () => projectFeed(state.events, state.world, state.rejects),
    [state.events, state.world, state.rejects],
  );
  const selected = state.selectedId && state.world ? state.world.entities[state.selectedId] : undefined;
  const mapName = state.world?.maps[state.currentMapId]?.name ?? "World";
  const turnEntity = state.world && currentTurnId(state.world) ? state.world.entities[currentTurnId(state.world)!] : undefined;

  return (
    <div className={`app ${state.mapExpanded ? "expanded" : ""} tab-${mobileTab}${worldView ? " view-world" : ""}`}>
      <header className="topbar">
        <select
          value={state.campaignId ?? ""}
          onChange={(ev) => {
            if (ev.target.value) {
              open(ev.target.value).catch((err: Error) => fail(err));
            }
          }}
        >
          <option value="">Campaign</option>
          {state.campaigns.map((campaign) => (
            <option key={campaign.id} value={campaign.id}>
              {campaign.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            const name = typeof window !== "undefined" ? window.prompt("Campaign name", "Untitled") : "Untitled";
            if (!name) {
              return;
            }
            createCampaign(name)
              .then(async (body) => {
                const list = await listCampaigns();
                dispatch({ type: "campaigns", campaigns: list.campaigns });
                await open(body.id);
              })
              .catch((err: Error) => fail(err));
          }}
        >
          Create
        </button>
        <button
          type="button"
          disabled={!state.campaignId}
          onClick={() => {
            if (!state.campaignId) {
              return;
            }
            branchCampaign(state.campaignId)
              .then(async (body) => {
                const list = await listCampaigns();
                dispatch({ type: "campaigns", campaigns: list.campaigns });
                await open(body.id);
              })
              .catch((err: Error) => fail(err));
          }}
        >
          Branch
        </button>
        <div className="grow crumb">
          {state.world
            ? breadcrumb(state.world, state.currentMapId).map((map) => map.name).join(" › ")
            : mapName}
        </div>
        <div>
          {state.world?.encounter
            ? `⚔ Round ${state.world.encounter.round} · ${turnEntity?.name ?? "—"}'s turn`
            : "No encounter"}
        </div>
        <button type="button" aria-pressed={worldView} onClick={() => setWorldView(!worldView)}>
          World
        </button>
        <button type="button" disabled={!state.campaignId} onClick={() => send({ kind: "undo" })}>
          ↶ Undo
        </button>
        <button type="button" onClick={() => setMenuOpen(!menuOpen)}>
          ☰
        </button>
        {menuOpen ? (
          <div className="popover" style={{ right: 8, top: 36, left: "auto" }}>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                loadGoblinCellarDemo().catch((err: Error) => fail(err));
              }}
            >
              Load demo: goblin cellar fight
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                loadFighterSkeletonDemo().catch((err: Error) => fail(err));
              }}
            >
              Load demo: fighter vs skeleton + goblins
            </button>
            <button
              type="button"
              onClick={() => {
                setWorldView(true);
                setMenuOpen(false);
              }}
            >
              World
            </button>
            {(["log", "maps", "spawn", "legal", "settings"] as Drawer[]).map((drawer) => (
              <button
                key={drawer}
                type="button"
                onClick={() => {
                  dispatch({ type: "drawer", drawer });
                  setMenuOpen(false);
                }}
              >
                {drawer === "log" ? "Event log" : drawer === "maps" ? "Map tree" : drawer === "spawn" ? "Spawn & effects" : drawer === "legal" ? "Legal / NOTICE" : "Settings"}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      <div className="world-screen">
        <WorldPanel
          world={state.world}
          generators={worldGenerators}
          labels={generatorLabels}
          onCreate={(generatorId, seed) => {
            const command: Record<string, unknown> = { kind: "createWorld", generatorId };
            if (seed) {
              command["seed"] = seed;
            }
            send(command).catch((err: Error) => fail(err));
          }}
          onLookup={(id) => {
            if (generatorLabels[id]) {
              return;
            }
            getGenerator(id)
              .then((row) => setGeneratorLabels((current) => ({ ...current, [row.id]: row.label })))
              .catch(() => undefined);
          }}
          linking={linking}
          onLink={() => {
            setLinking({ running: true, done: linking?.done ?? 0, total: linking?.total ?? 0 });
            send({ kind: "linkWorld" }).catch((err: Error) => fail(err));
          }}
          detailItem={detailItem}
          onDetailItem={(id) => {
            setDetailItem({ running: true, id });
            send({ kind: "detailItem", id }).catch((err: Error) => fail(err));
          }}
        />
      </div>
      <div className="columns">
        {state.world ? (
          <LeftColumn
            world={state.world}
            mapId={state.currentMapId}
            selectedId={state.selectedId}
            onSelect={(id) => dispatch({ type: "select", id })}
            onOpenMap={(id) => dispatch({ type: "map", id })}
          />
        ) : (
          <aside className="left muted">Open a campaign.</aside>
        )}
        <main className="center">
          <Chat
            items={items}
            events={state.events}
            traces={traces}
            debug={debug}
            onToggleDebug={toggleDebug}
            onUndo={() => send({ kind: "undo" })}
            onDecide={(rootSeq, decisionId, optionId) => send({ kind: "resolveDecision", rootSeq, decisionId, answer: { optionId } })}
            onCancel={() => send({ kind: "cancelAction" })}
            paused={Boolean(state.world?.pending)}
          />
        </main>
        <section className="right">
          {state.world ? (
            <MapPane
              world={state.world}
              mapId={state.currentMapId}
              selectedId={state.selectedId}
              armed={state.armed}
              expanded={state.mapExpanded}
              popover={state.popover}
              onSelect={(id) => {
                if (state.armed?.kind === "strike") {
                  dispatch({
                    type: "strikePick",
                    pick: {
                      weapon: state.strikePick?.weapon ?? "",
                      target: id,
                      ...(state.strikePick?.nonlethal ? { nonlethal: true } : {}),
                    },
                  });
                  dispatch({ type: "select", id });
                  return;
                }
                dispatch({ type: "select", id });
              }}
              onExpand={() => {
                const next = !state.mapExpanded;
                dispatch({ type: "expanded", value: next });
                try {
                  localStorage.setItem("gm-engine.mapExpanded", next ? "1" : "0");
                } catch {
                  /* ignore */
                }
              }}
              onSquare={(square, _client) => {
                if (state.armed && "square" in state.armed) {
                  send({
                    kind: "startActivity",
                    activity: state.armed.kind,
                    actor: state.armed.actor,
                    targets: [],
                    params: { x: square.x, y: square.y },
                  }).catch((err: Error) => fail(err));
                  dispatch({ type: "armed", armed: null });
                  return;
                }
                const actor = selected ?? (turnEntity as Entity | undefined);
                if (actor && (!state.world?.encounter || actor.id === currentTurnId(state.world))) {
                  dispatch({ type: "popover", popover: { x: square.x, y: square.y, square } });
                }
              }}
              onStride={(square) => {
                const actor = state.selectedId ?? currentTurnId(state.world!);
                if (actor) {
                  send({ kind: "startActivity", activity: "stride", actor, targets: [], params: { x: square.x, y: square.y } }).catch(
                    (err: Error) => fail(err),
                  );
                }
                dispatch({ type: "popover", popover: null });
              }}
              onStep={(square) => {
                const actor = state.selectedId ?? currentTurnId(state.world!);
                if (actor) {
                  send({ kind: "startActivity", activity: "step", actor, targets: [], params: { x: square.x, y: square.y } }).catch(
                    (err: Error) => fail(err),
                  );
                }
                dispatch({ type: "popover", popover: null });
              }}
              onCrawl={(square) => {
                const actor = state.selectedId ?? currentTurnId(state.world!);
                if (actor) {
                  send({ kind: "startActivity", activity: "crawl", actor, targets: [], params: { x: square.x, y: square.y } }).catch(
                    (err: Error) => fail(err),
                  );
                }
                dispatch({ type: "popover", popover: null });
              }}
              onMove={(square) => {
                const actor = state.selectedId;
                if (actor) {
                  send({ kind: "moveEntity", id: actor, to: { kind: "map", mapId: state.currentMapId, at: square } }).catch((err: Error) =>
                    fail(err),
                  );
                }
                dispatch({ type: "popover", popover: null });
              }}
              onClosePopover={() => dispatch({ type: "popover", popover: null })}
            />
          ) : null}
          {selected ? (
            <SelectedPanel
              entity={selected}
              effective={state.effective}
              onEdit={(command) => send(command)}
            />
          ) : (
            <div className="selected-panel muted">Select an entity.</div>
          )}
        </section>
      </div>
      <nav className="mobile-tabs" aria-label="Views">
        {(["chat", "map", "party"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            className={mobileTab === tab ? "active" : undefined}
            onClick={() => setMobileTab(tab)}
          >
            {tab === "chat" ? "Chat" : tab === "map" ? "Map" : "Party"}
          </button>
        ))}
      </nav>
      <BottomBar
        legal={state.legal}
        world={state.world}
        selectedId={state.selectedId}
        strikePick={state.strikePick}
        onArm={(activity, actor) => dispatch({ type: "armed", armed: { kind: activity, actor, square: true } })}
        onStrikePick={(pick) => dispatch({ type: "strikePick", pick })}
        onCommand={(command) => send(command)}
        onSlash={async (text) => {
          if (!state.campaignId) {
            return;
          }
          try {
            if (text.startsWith("/")) {
              const result = await postSlash(state.campaignId, text, state.playerId);
              if (!result.ok) {
                fail(result.detail, result);
                return;
              }
              if (result.resync) {
                const [world, log] = await Promise.all([getState(state.campaignId), getEvents(state.campaignId, 0)]);
                dispatch({ type: "resync", world, events: log.events });
              } else {
                if (result.state) {
                  dispatch({ type: "world", world: result.state });
                }
                if (result.events) {
                  dispatch({ type: "events", events: result.events });
                }
              }
              return;
            }
            const speaker = state.selectedId && state.world?.entities[state.selectedId]?.kind === "pc" ? state.selectedId : "gm";
            await send({ kind: "say", speaker, text });
          } catch (err) {
            fail(err);
          }
        }}
      />
      <Drawers
        drawer={state.drawer}
        world={state.world}
        events={state.events}
        notice={state.notice}
        playerId={state.playerId}
        onClose={() => dispatch({ type: "drawer", drawer: null })}
        onPlayerId={(id) => dispatch({ type: "playerId", id })}
        onCommand={(command) => send(command)}
        onRewind={(toSeq, deleted) => {
          const ok =
            typeof window === "undefined"
              ? true
              : window.confirm(`Rewind to seq ${toSeq}? This deletes ${deleted} events; a backup is taken first.`);
          if (ok) {
            send({ kind: "rewind", toSeq }).catch((err: Error) => fail(err));
          }
        }}
      />
      <div className="toasts">
        {state.toasts.map((toast) => (
          <div key={toast.id} className="toast" onClick={() => dispatch({ type: "dismissToast", id: toast.id })}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}

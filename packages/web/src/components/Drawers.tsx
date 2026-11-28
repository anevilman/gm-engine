import { mapChildren } from "@gm-engine/core";
import { useState } from "react";
import type { Drawer, Entity, MapNode, WorldState } from "../model.ts";
import { iwrText } from "../creature.ts";
import { AURA_HOOKS, GROUND_HOOKS, RING_HOOKS } from "../presets.ts";

export function Drawers(props: {
  drawer: Drawer;
  world: WorldState | null;
  events: { seq: number; source: string; actor: { kind: string; pcId?: string; role?: string }; authority: string; command: { type: string; payload: unknown }; causedBy?: number }[];
  notice: string;
  playerId: string;
  onClose: () => void;
  onPlayerId: (id: string) => void;
  onCommand: (command: Record<string, unknown>) => void;
  onRewind: (toSeq: number, deleted: number) => void;
}) {
  if (!props.drawer) {
    return null;
  }
  return (
    <>
      <div className="drawer-backdrop" onClick={props.onClose} />
      <aside className="drawer">
        <div className="row">
          <b>{title(props.drawer)}</b>
          <button type="button" onClick={props.onClose}>
            Close
          </button>
        </div>
        {props.drawer === "log" ? <EventLog events={props.events} onRewind={props.onRewind} /> : null}
        {props.drawer === "maps" && props.world ? <MapTree world={props.world} onCommand={props.onCommand} /> : null}
        {props.drawer === "spawn" && props.world ? <SpawnTools world={props.world} onCommand={props.onCommand} /> : null}
        {props.drawer === "legal" ? <pre>{props.notice}</pre> : null}
        {props.drawer === "settings" ? (
          <label>
            Player id <input value={props.playerId} onChange={(ev) => props.onPlayerId(ev.target.value)} />
          </label>
        ) : null}
      </aside>
    </>
  );
}

function title(drawer: Drawer): string {
  if (drawer === "log") {
    return "Event log";
  }
  if (drawer === "maps") {
    return "Map tree";
  }
  if (drawer === "spawn") {
    return "Spawn & effects";
  }
  if (drawer === "legal") {
    return "Legal / NOTICE";
  }
  return "Settings";
}

function EventLog(props: {
  events: { seq: number; source: string; actor: { kind: string; pcId?: string; role?: string }; authority: string; command: { type: string; payload: unknown }; causedBy?: number }[];
  onRewind: (toSeq: number, deleted: number) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <table>
      <thead>
        <tr>
          <th>seq</th>
          <th>src</th>
          <th>kind</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {props.events.map((event) => {
          const actor =
            event.actor.kind === "gm"
              ? "gm"
              : event.actor.kind === "player"
                ? `player:${event.actor.pcId ?? ""}`
                : event.actor.kind === "ai"
                  ? `ai:${event.actor.role ?? ""}`
                  : "engine";
          return (
            <tr key={event.seq}>
              <td>{event.seq}</td>
              <td>
                {event.source} {actor}
                {event.authority === "override" ? " ⚠" : ""}
                {event.causedBy !== undefined ? ` ←${event.causedBy}` : ""}
              </td>
              <td>
                <button type="button" className="link" onClick={() => setOpen(open === event.seq ? null : event.seq)}>
                  {event.command.type}
                </button>
                {open === event.seq ? <pre>{JSON.stringify(event.command.payload, null, 2)}</pre> : null}
              </td>
              <td>
                <button
                  type="button"
                  onClick={() => {
                    const deleted = props.events.filter((row) => row.seq > event.seq).length;
                    props.onRewind(event.seq, deleted);
                  }}
                >
                  Rewind to here
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MapTree(props: { world: WorldState; onCommand: (command: Record<string, unknown>) => void }) {
  const maps = Object.values(props.world.maps);
  const [parent, setParent] = useState(props.world.worldMapId);
  const [name, setName] = useState("Town");
  const [kind, setKind] = useState("settlement");
  const [selected, setSelected] = useState(props.world.worldMapId);
  const [gridOn, setGridOn] = useState(false);
  const [cols, setCols] = useState(10);
  const [rows, setRows] = useState(10);
  const [rename, setRename] = useState("");
  const [newParent, setNewParent] = useState(props.world.worldMapId);
  const [generated, setGenerated] = useState(false);
  return (
    <div>
      <ul>
        {walkMaps(props.world).map((row) => (
          <li key={row.map.id}>
            {"  ".repeat(row.depth)}
            {row.map.name} [{row.map.kind}] {row.map.grid ? `${row.map.grid.cols}×${row.map.grid.rows}` : ""}
            {row.map.visibility === "gm" ? " gm" : ""}
          </li>
        ))}
      </ul>
      <div className="row">
        <select value={parent} onChange={(ev) => setParent(ev.target.value)}>
          <option value="">(loose)</option>
          {maps.map((map) => (
            <option key={map.id} value={map.id}>
              {map.name}
            </option>
          ))}
        </select>
        <input value={name} onChange={(ev) => setName(ev.target.value)} />
        <select value={kind} onChange={(ev) => setKind(ev.target.value)}>
          <option>settlement</option>
          <option>site</option>
          <option>room</option>
          <option>battlemap</option>
        </select>
        <label>
          <input type="checkbox" checked={gridOn} onChange={(ev) => setGridOn(ev.target.checked)} /> grid
        </label>
        <label>
          <input type="checkbox" checked={generated} onChange={(ev) => setGenerated(ev.target.checked)} /> generated
        </label>
        <input type="number" value={cols} onChange={(ev) => setCols(Number(ev.target.value))} />
        <input type="number" value={rows} onChange={(ev) => setRows(Number(ev.target.value))} />
        <button
          type="button"
          onClick={() =>
            props.onCommand({
              kind: "createMap",
              ...(parent ? { parentMapId: parent } : {}),
              name,
              mapKind: kind,
              ...(gridOn ? { grid: { cols, rows, squareFt: 5, blocked: [] } } : {}),
              ...(generated ? { generated: true } : {}),
            })
          }
        >
          Create map
        </button>
      </div>
      <div className="row">
        <select value={selected} onChange={(ev) => setSelected(ev.target.value)}>
          {maps.map((map) => (
            <option key={map.id} value={map.id}>
              {map.name}
            </option>
          ))}
        </select>
        <input value={rename} onChange={(ev) => setRename(ev.target.value)} placeholder="rename" />
        <button type="button" onClick={() => props.onCommand({ kind: "editMap", mapId: selected, patch: [{ op: "set", path: ["name"], value: rename }] })}>
          Rename
        </button>
        <select value={newParent} onChange={(ev) => setNewParent(ev.target.value)}>
          {maps.map((map) => (
            <option key={map.id} value={map.id}>
              {map.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => props.onCommand({ kind: "moveMap", mapId: selected, newParent })}>
          Reparent
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "setWorldMap", mapId: selected })}>
          Set as world
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "reveal", id: selected })}>
          Reveal
        </button>
        <button
          type="button"
          onClick={() => props.onCommand({ kind: "editMap", mapId: selected, patch: [{ op: "set", path: ["grid"], value: { cols, rows, squareFt: 5, blocked: [] } }] })}
        >
          Set grid
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "editMap", mapId: selected, patch: [{ op: "delete", path: ["grid"] }] })}>
          Clear grid
        </button>
      </div>
    </div>
  );
}

function walkMaps(world: WorldState): { map: MapNode; depth: number }[] {
  const rows: { map: MapNode; depth: number }[] = [];
  const seen = new Set<string>();
  function walk(id: string, depth: number) {
    const map = world.maps[id];
    if (seen.has(id) || !map) {
      return;
    }
    seen.add(id);
    rows.push({ map, depth });
    for (const childId of mapChildren(world, id)) {
      walk(childId, depth + 1);
    }
  }
  if (world.worldMapId) {
    walk(world.worldMapId, 0);
  }
  for (const map of Object.values(world.maps)) {
    if (!seen.has(map.id)) {
      rows.push({ map, depth: 0 });
    }
  }
  return rows;
}

function SpawnTools(props: { world: WorldState; onCommand: (command: Record<string, unknown>) => void }) {
  const entities = Object.values(props.world.entities).filter((entity) => entity.kind !== "activity");
  const maps = Object.values(props.world.maps);
  const [name, setName] = useState("Ada");
  const [kind, setKind] = useState("pc");
  const [mapId, setMapId] = useState(maps[0]?.id ?? "world");
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [selected, setSelected] = useState(entities[0]?.id ?? "");
  const [slug, setSlug] = useState("frightened");
  const [hooks, setHooks] = useState("");
  const [fxValue, setFxValue] = useState("1");
  const [participants, setParticipants] = useState<string[]>([]);
  const [generated, setGenerated] = useState(false);
  function at(): { kind: "map"; mapId: string; at?: { x: number; y: number } } {
    const loc: { kind: "map"; mapId: string; at?: { x: number; y: number } } = { kind: "map", mapId };
    if (x !== "" && y !== "") {
      loc.at = { x: Number(x), y: Number(y) };
    }
    return loc;
  }
  const target = props.world.entities[selected] as Entity | undefined;
  const effects = target?.fields.effects ?? props.world.maps[selected]?.effects ?? [];
  return (
    <div>
      <div className="row">
        <input value={name} onChange={(ev) => setName(ev.target.value)} />
        <select value={kind} onChange={(ev) => setKind(ev.target.value)}>
          <option>pc</option>
          <option>npc</option>
          <option>creature</option>
          <option>item</option>
          <option>feature</option>
        </select>
        <select value={mapId} onChange={(ev) => setMapId(ev.target.value)}>
          {maps.map((map) => (
            <option key={map.id} value={map.id}>
              {map.name}
            </option>
          ))}
        </select>
        <input value={x} onChange={(ev) => setX(ev.target.value)} placeholder="x" />
        <input value={y} onChange={(ev) => setY(ev.target.value)} placeholder="y" />
        <label>
          <input type="checkbox" checked={generated} onChange={(ev) => setGenerated(ev.target.checked)} /> generated
        </label>
        <button
          type="button"
          onClick={() =>
            props.onCommand({
              kind: "spawnEntity",
              from: { freeform: { name, kind } },
              at: at(),
              ...(generated ? { generated: true } : {}),
            })
          }
        >
          Spawn
        </button>
        <button
          type="button"
          onClick={() =>
            props.onCommand({
              kind: "spawnEntity",
              from: { templateId: "goblin-warrior" },
              at: at(),
              name,
            })
          }
        >
          Spawn goblin warrior
        </button>
      </div>
      <div className="row">
        <select value={selected} onChange={(ev) => setSelected(ev.target.value)}>
          {entities.map((entity) => (
            <option key={entity.id} value={entity.id}>
              {entity.name}
            </option>
          ))}
          {maps.map((map) => (
            <option key={map.id} value={map.id}>
              map {map.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => props.onCommand({ kind: "removeEntity", id: selected })}>
          Remove
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "reveal", id: selected })}>
          Reveal
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "killEntity", id: selected })}>
          Kill
        </button>
      </div>
      <div className="row">
        <input value={slug} onChange={(ev) => setSlug(ev.target.value)} />
        <input value={fxValue} onChange={(ev) => setFxValue(ev.target.value)} />
        <button
          type="button"
          onClick={() => {
            const effect: Record<string, unknown> = { slug, duration: { kind: "unlimited" } };
            if (fxValue !== "") {
              effect["value"] = Number(fxValue);
            }
            if (hooks.trim()) {
              effect["hooks"] = JSON.parse(hooks);
            }
            props.onCommand({ kind: "addEffect", target: selected, effect });
          }}
        >
          Add effect
        </button>
        <button type="button" onClick={() => { setSlug("ring-ward"); setHooks(JSON.stringify(RING_HOOKS, null, 2)); }}>
          magic ring
        </button>
        <button type="button" onClick={() => { setSlug("blessed-ground"); setHooks(JSON.stringify(GROUND_HOOKS, null, 2)); }}>
          blessed ground
        </button>
        <button type="button" onClick={() => { setSlug("courage"); setHooks(JSON.stringify(AURA_HOOKS, null, 2)); }}>
          aura of courage
        </button>
      </div>
      <textarea value={hooks} onChange={(ev) => setHooks(ev.target.value)} placeholder="hooks JSON" />
      {target && iwrText(target) ? <div className="muted">{iwrText(target)}</div> : null}
      {effects.map((effect) => (
        <div key={effect.id} className="row">
          {effect.slug} {effect.id}
          <button type="button" onClick={() => props.onCommand({ kind: "removeEffect", target: selected, effectId: effect.id })}>
            Remove
          </button>
        </div>
      ))}
      <div className="section-label">Encounter</div>
      <select
        multiple
        value={participants}
        onChange={(ev) => setParticipants(Array.from(ev.target.selectedOptions, (opt) => opt.value))}
      >
        {entities.filter((entity) => entity.kind === "pc" || entity.kind === "npc" || entity.kind === "creature").map((entity) => (
          <option key={entity.id} value={entity.id}>
            {entity.name}
          </option>
        ))}
      </select>
      <div className="row">
        <button type="button" onClick={() => props.onCommand({ kind: "startEncounter", mapId, participants })}>
          Start encounter
        </button>
        <button type="button" onClick={() => props.onCommand({ kind: "endEncounter" })}>
          End encounter
        </button>
      </div>
    </div>
  );
}

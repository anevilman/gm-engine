import type { Armed, Entity, WorldState } from "../model.ts";
import { conditionsOf, currentTurnId, initials, isCreature, markedOut, onMap, sideColor } from "../creature.ts";

export function MapPane(props: {
  world: WorldState;
  mapId: string;
  selectedId: string | null;
  armed: Armed;
  expanded: boolean;
  popover: { x: number; y: number; square: { x: number; y: number } } | null;
  onSelect: (id: string) => void;
  onExpand: () => void;
  onSquare: (square: { x: number; y: number }, client: { x: number; y: number }) => void;
  onStride: (square: { x: number; y: number }) => void;
  onStep: (square: { x: number; y: number }) => void;
  onCrawl: (square: { x: number; y: number }) => void;
  onMove: (square: { x: number; y: number }) => void;
  onClosePopover: () => void;
}) {
  const map = props.world.maps[props.mapId];
  const turn = currentTurnId(props.world);
  const tokens = Object.values(props.world.entities).filter((entity) => entity.kind !== "activity" && onMap(entity, props.mapId));
  if (!map) {
    return (
      <div className="map-wrap">
        <div className="muted">No map.</div>
      </div>
    );
  }
  if (!map.grid) {
    return (
      <div className="map-wrap">
        <div className="map-head">
          <b>MAP: {map.name}</b>
          <button type="button" onClick={props.onExpand} title="expand">
            ⤢
          </button>
        </div>
        <div className="muted">Theater of the mind</div>
        <ul>
          {tokens.map((entity) => (
            <li key={entity.id}>
              <button type="button" className="link" onClick={() => props.onSelect(entity.id)}>
                {entity.name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const { cols, rows, blocked } = map.grid;
  const blockedSet = new Set(blocked.map((sq) => `${sq.x},${sq.y}`));
  const size = Math.max(12, Math.min(28, Math.floor(380 / Math.max(cols, rows))));
  const width = cols * size;
  const height = rows * size;
  const background = map.background?.asset;
  const line = background ? "rgba(255,255,255,0.28)" : "#2c3344";
  return (
    <div className="map-wrap">
      <div className="map-head">
        <b>MAP: {map.name}</b>
        <button type="button" onClick={props.onExpand} title="expand">
          ⤢
        </button>
      </div>
      <svg
        className={background ? "grid has-art" : "grid"}
        viewBox={`0 0 ${width} ${height}`}
        style={{ touchAction: "manipulation", ["--cols" as string]: String(cols) }}
        onPointerUp={(ev) => {
          if (ev.button !== 0) {
            return;
          }
          const svg = ev.currentTarget;
          const rect = svg.getBoundingClientRect();
          const x = Math.floor(((ev.clientX - rect.left) / rect.width) * cols);
          const y = Math.floor(((ev.clientY - rect.top) / rect.height) * rows);
          if (x < 0 || y < 0 || x >= cols || y >= rows) {
            return;
          }
          const occupant = tokens.find((entity) => entity.location.kind === "map" && entity.location.at?.x === x && entity.location.at?.y === y);
          if (occupant) {
            props.onSelect(occupant.id);
            return;
          }
          props.onSquare({ x, y }, { x: ev.clientX, y: ev.clientY });
        }}
      >
        {background ? (
          <image href={background} x={0} y={0} width={width} height={height} preserveAspectRatio="none" />
        ) : null}
        {Array.from({ length: rows }, (_, y) =>
          Array.from({ length: cols }, (__, x) => (
            <rect
              key={`${x}-${y}`}
              x={x * size}
              y={y * size}
              width={size}
              height={size}
              fill={
                background
                  ? blockedSet.has(`${x},${y}`)
                    ? "rgba(0,0,0,0.22)"
                    : "transparent"
                  : blockedSet.has(`${x},${y}`)
                    ? "#2a2030"
                    : "#151924"
              }
              stroke="none"
            />
          )),
        )}
        {Array.from({ length: cols + 1 }, (_, x) => (
          <line key={`v${x}`} x1={x * size} y1={0} x2={x * size} y2={height} stroke={line} strokeWidth="1" />
        ))}
        {Array.from({ length: rows + 1 }, (_, y) => (
          <line key={`h${y}`} x1={0} y1={y * size} x2={width} y2={y * size} stroke={line} strokeWidth="1" />
        ))}
        {tokens.map((entity) => (
          <Token
            key={entity.id}
            world={props.world}
            entity={entity}
            size={size}
            current={entity.id === turn}
            selected={entity.id === props.selectedId}
          />
        ))}
      </svg>
      {props.popover ? (
        <div className="popover" style={{ left: 8, top: 48 }}>
          <button type="button" onClick={() => props.onStride(props.popover!.square)}>
            Stride
          </button>
          <button type="button" onClick={() => props.onStep(props.popover!.square)}>
            Step
          </button>
          <button type="button" onClick={() => props.onCrawl(props.popover!.square)}>
            Crawl
          </button>
          <button type="button" onClick={() => props.onMove(props.popover!.square)}>
            Move (moveEntity)
          </button>
          <button type="button" onClick={props.onClosePopover}>
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Token(props: { world: WorldState; entity: Entity; size: number; current: boolean; selected: boolean }) {
  if (props.entity.location.kind !== "map" || !props.entity.location.at) {
    return null;
  }
  const { x, y } = props.entity.location.at;
  const cx = x * props.size + props.size / 2;
  const cy = y * props.size + props.size / 2;
  const r = props.size * 0.38;
  const absent = isCreature(props.entity) && markedOut(props.world, props.entity.id);
  const color = absent ? "#9aa3b2" : sideColor(props.entity.fields.side);
  const labelSize = Math.max(8, props.size * 0.38);
  const badges = isCreature(props.entity) ? conditionsOf(props.entity) : [];
  return (
    <g className={absent ? "token absent" : "token"}>
      {props.current ? <circle cx={cx} cy={cy} r={r + 3} fill="none" stroke={props.selected ? "#fff" : "#8ec8ff"} strokeWidth="2" /> : null}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="rgba(8,10,14,0.62)"
        stroke={props.selected ? "#fff" : color}
        strokeWidth={Math.max(2, props.size * 0.1)}
      />
      <text
        x={cx}
        y={cy + labelSize * 0.35}
        textAnchor="middle"
        fontSize={labelSize}
        fill="#fff"
        stroke="#000"
        strokeWidth="0.7"
        paintOrder="stroke"
      >
        {absent ? "✕" : initials(props.entity.name)}
      </text>
      {badges.length > 0 ? (
        <text x={cx} y={cy + r + Math.max(6, props.size * 0.28)} textAnchor="middle" fontSize={Math.max(6, props.size * 0.22)} fill="#ffe08a">
          <title>{badges.join(", ")}</title>
          {badges.join(" ")}
        </text>
      ) : null}
    </g>
  );
}

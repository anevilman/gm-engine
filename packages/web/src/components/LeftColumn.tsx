import type { Entity, WorldState } from "../model.ts";
import { actionsOf, childrenOf, conditionsOf, currentTurnId, isCreature, iwrText, markedOut, onMap } from "../creature.ts";

export function LeftColumn(props: {
  world: WorldState;
  mapId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenMap: (id: string) => void;
}) {
  const { world, mapId } = props;
  const turn = currentTurnId(world);
  const pcs = Object.values(world.entities).filter((entity) => entity.kind === "pc");
  const party =
    pcs.length > 0
      ? pcs
      : Object.values(world.entities).filter((entity) => isCreature(entity) && onMap(entity, mapId) && entity.kind !== "activity");
  const hereMaps = childrenOf(world, mapId);
  const hereOthers = Object.values(world.entities).filter(
    (entity) => entity.kind !== "activity" && entity.kind !== "pc" && onMap(entity, mapId) && (entity.kind === "npc" || entity.kind === "item" || entity.kind === "feature"),
  );
  return (
    <aside className="left">
      {world.encounter ? (
        <div className="col-block">
          <div className="section-label">INITIATIVE</div>
          <ul className="init">
            {world.encounter.order.map((id) => {
              const entity = world.entities[id];
              const absent = entity ? markedOut(world, id) : false;
              return (
                <li key={id} className={`${id === turn ? "current" : ""} ${absent ? "absent" : ""}`}>
                  <button type="button" className="link" onClick={() => props.onSelect(id)}>
                    {id === turn ? "▶ " : ""}
                    {entity?.name ?? id}
                    {absent ? " ☠" : ""}
                  </button>
                  {entity
                    ? conditionsOf(entity).map((slug) => (
                        <span key={slug} className="badge">
                          {slug}
                        </span>
                      ))
                    : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="col-block">
        <div className="section-label">PARTY</div>
        {party.map((entity) => (
          <PartyCard
            key={entity.id}
            entity={entity}
            selected={entity.id === props.selectedId}
            onSelect={() => props.onSelect(entity.id)}
          />
        ))}
      </div>
      {!world.encounter ? (
        <div className="col-block">
          <div className="section-label">HERE</div>
          <div className="here">
            {hereMaps.map((map) => (
              <button key={map.id} type="button" className="link" onClick={() => props.onOpenMap(map.id)}>
                {map.name}
              </button>
            ))}
            {hereOthers.map((entity) => (
              <button key={entity.id} type="button" className="link" onClick={() => props.onSelect(entity.id)}>
                {entity.name} [{entity.kind}]
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </aside>
  );
}

function PartyCard(props: { entity: Entity; selected: boolean; onSelect: () => void }) {
  const hp = props.entity.fields.hp ?? { current: 0, max: 1, temp: 0 };
  const iwr = iwrText(props.entity);
  const pct = hp.max > 0 ? Math.max(0, Math.min(100, (hp.current / hp.max) * 100)) : 0;
  const acts = actionsOf(props.entity);
  const pips = `${"◆".repeat(acts.left)}${"◇".repeat(Math.max(0, 3 - acts.left))}${acts.reaction ? " ⟲" : ""}`;
  return (
    <div className={`party-card ${props.selected ? "selected" : ""}`} onClick={props.onSelect}>
      <div>
        <b>{props.entity.name}</b>
      </div>
      <div className={`hpbar ${pct < 35 ? "low" : ""}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="muted">
        HP {hp.current}/{hp.max} · AC {props.entity.fields.ac ?? "—"} · <span className="pips">{pips}</span>
      </div>
      {iwr ? <div className="muted">{iwr}</div> : null}
      <div>
        {conditionsOf(props.entity).map((slug) => (
          <span key={slug} className="badge">
            {slug}
          </span>
        ))}
      </div>
    </div>
  );
}

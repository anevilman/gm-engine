import { useState } from "react";
import { actionsOf, isCreature, iwrText } from "../creature.ts";
import type { Entity } from "../model.ts";
import type { ClientState } from "../reducer.ts";

export function SelectedPanel(props: {
  entity: Entity;
  effective: ClientState["effective"];
  onEdit: (command: Record<string, unknown>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState(JSON.stringify(props.entity.fields, null, 2));
  const [notes, setNotes] = useState(props.entity.notes.public);
  const hp = props.entity.fields.hp;
  const acts = isCreature(props.entity) ? actionsOf(props.entity) : null;
  const iwr = iwrText(props.entity);
  return (
    <div className="selected-panel">
      <div>
        <b>{props.entity.name}</b> <span className="muted">[{props.entity.kind}]</span>
        <button type="button" onClick={() => setEditing(!editing)}>
          Edit
        </button>
      </div>
      {hp ? (
        <div>
          HP {hp.current}/{hp.max} · AC {props.entity.fields.ac}
          {acts ? ` · actions ${acts.left}${acts.reaction ? " R" : ""}` : ""}
        </div>
      ) : null}
      {iwr ? <div className="muted">{iwr}</div> : null}
      {props.effective ? (
        <table>
          <tbody>
            {Object.entries(props.effective).map(([stat, info]) => (
              <tr key={stat} title={info.applied.map((mod) => `${mod.value >= 0 ? "+" : ""}${mod.value} ${mod.from}`).join(", ")}>
                <td>{stat}</td>
                <td>{info.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {editing ? (
        <div className="edit-box">
          <p className="muted">Player override: this writes fields and does not fire rules.</p>
          <textarea value={fields} onChange={(ev) => setFields(ev.target.value)} />
          <div className="row">
            <button
              type="button"
              onClick={() => {
                const ok =
                  typeof window === "undefined"
                    ? true
                    : window.confirm("This is a player override. Fields are written with no rules firing. Continue?");
                if (!ok) {
                  return;
                }
                props.onEdit({
                  kind: "override",
                  inner: { kind: "setField", id: props.entity.id, path: "fields", value: JSON.parse(fields) as unknown },
                });
              }}
            >
              Save fields
            </button>
            <input value={notes} onChange={(ev) => setNotes(ev.target.value)} />
            <button
              type="button"
              onClick={() =>
                props.onEdit({
                  kind: "override",
                  inner: { kind: "editNotes", id: props.entity.id, which: "public", text: notes },
                })
              }
            >
              Save notes
            </button>
            <button type="button" onClick={() => props.onEdit({ kind: "pin", id: props.entity.id, path: "fields.hp" })}>
              Pin HP
            </button>
            <button type="button" onClick={() => props.onEdit({ kind: "unpin", id: props.entity.id, path: "fields.hp" })}>
              Unpin HP
            </button>
            <button
              type="button"
              onClick={() => {
                const ok = typeof window === "undefined" ? true : window.confirm("Kill this entity?");
                if (ok) {
                  props.onEdit({ kind: "killEntity", id: props.entity.id });
                }
              }}
            >
              Kill
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

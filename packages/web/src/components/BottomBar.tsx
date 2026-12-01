import { useState } from "react";
import type { LegalCommand, WorldState } from "../model.ts";

export function BottomBar(props: {
  legal: LegalCommand[];
  world: WorldState | null;
  selectedId: string | null;
  strikePick: { weapon: string; target: string; nonlethal?: boolean } | null;
  onArm: (activity: string, actor: string) => void;
  onStrikePick: (pick: { weapon: string; target: string; nonlethal?: boolean }) => void;
  onCommand: (command: Record<string, unknown>) => void;
  onSlash: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [openStrike, setOpenStrike] = useState(false);
  const byActivity = new Map<string, LegalCommand[]>();
  for (const cmd of props.legal) {
    const list = byActivity.get(cmd.activity) ?? [];
    list.push(cmd);
    byActivity.set(cmd.activity, list);
  }
  const strikes = byActivity.get("strike") ?? [];
  const actor = props.legal[0]?.actor;
  const strikeKey = (params: Record<string, unknown> | undefined): string => {
    const weapon = String(params?.["weapon"] ?? "");
    return params?.["nonlethal"] === true ? `${weapon}|nonlethal` : weapon;
  };
  const selectedKey = props.strikePick
    ? strikeKey({ weapon: props.strikePick.weapon, ...(props.strikePick.nonlethal ? { nonlethal: true } : {}) })
    : strikeKey(strikes[0]?.params?.[0]);
  const selectedStrike = strikes.find((cmd) => strikeKey(cmd.params?.[0]) === selectedKey) ?? strikes[0];
  const selectedParams = selectedStrike?.params?.[0];
  return (
    <footer className="bottom">
      <div className="actions">
        {strikes.length > 0 ? (
          <span className="picker">
            <button type="button" onClick={() => setOpenStrike(!openStrike)}>
              Strike ▾
            </button>
            {openStrike ? (
              <>
                <select
                  value={selectedKey}
                  onChange={(ev) => {
                    const next = strikes.find((cmd) => strikeKey(cmd.params?.[0]) === ev.target.value);
                    const params = next?.params?.[0];
                    const weapon = String(params?.["weapon"] ?? "");
                    const target = props.strikePick?.target ?? next?.targetSets[0]?.[0] ?? "";
                    props.onStrikePick({
                      weapon,
                      target,
                      ...(params?.["nonlethal"] === true ? { nonlethal: true } : {}),
                    });
                  }}
                >
                  {strikes.map((cmd) => {
                    const params = cmd.params?.[0];
                    const key = strikeKey(params);
                    return (
                      <option key={key} value={key}>
                        {cmd.label}
                      </option>
                    );
                  })}
                </select>
                <select
                  value={props.strikePick?.target ?? selectedStrike?.targetSets[0]?.[0] ?? ""}
                  onChange={(ev) =>
                    props.onStrikePick({
                      weapon: String(selectedParams?.["weapon"] ?? ""),
                      target: ev.target.value,
                      ...(selectedParams?.["nonlethal"] === true ? { nonlethal: true } : {}),
                    })
                  }
                >
                  {unique(selectedStrike?.targetSets.flat() ?? []).map((id) => (
                    <option key={id} value={id}>
                      {props.world?.entities[id]?.name ?? id}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const target = props.strikePick?.target ?? selectedStrike?.targetSets[0]?.[0];
                    const allowed = selectedStrike?.targetSets.some((set) => set.length === 1 && set[0] === target);
                    if (actor && target && selectedParams && allowed) {
                      props.onCommand({
                        kind: "startActivity",
                        activity: "strike",
                        actor,
                        targets: [target],
                        params: selectedParams,
                      });
                      setOpenStrike(false);
                    }
                  }}
                >
                  Go
                </button>
              </>
            ) : null}
          </span>
        ) : null}
        {byActivity.has("stride") && actor ? (
          <button type="button" onClick={() => props.onArm("stride", actor)}>
            Stride
          </button>
        ) : null}
        {byActivity.has("step") && actor ? (
          <button type="button" onClick={() => props.onArm("step", actor)}>
            Step
          </button>
        ) : null}
        {byActivity.has("crawl") && actor ? (
          <button type="button" onClick={() => props.onArm("crawl", actor)}>
            Crawl
          </button>
        ) : null}
        {byActivity.has("stand") && actor ? (
          <button type="button" onClick={() => props.onCommand({ kind: "startActivity", activity: "stand", actor, targets: [] })}>
            Stand
          </button>
        ) : null}
        {extraCommands(byActivity).map((cmd) =>
          cmd.needs === "square" ? (
            <button key={cmd.activity} type="button" onClick={() => props.onArm(cmd.activity, cmd.actor)}>
              {cmd.label}
            </button>
          ) : (
            <button
              key={cmd.activity}
              type="button"
              onClick={() =>
                props.onCommand({
                  kind: "startActivity",
                  activity: cmd.activity,
                  actor: cmd.actor,
                  targets: cmd.targetSets[0] ?? [],
                  ...(cmd.params?.[0] ? { params: cmd.params[0] } : {}),
                })
              }
            >
              {cmd.label}
            </button>
          ),
        )}
        {byActivity.has("power-attack") && actor ? (
          <button type="button" onClick={() => {
            const cmd = byActivity.get("power-attack")![0]!;
            const target = cmd.targetSets[0]?.[0];
            props.onCommand({
              kind: "startActivity",
              activity: "power-attack",
              actor,
              targets: target ? [target] : [],
              ...(cmd.params?.[0] ? { params: cmd.params[0] } : {}),
            });
          }}>
            Power Attack
          </button>
        ) : null}
        {byActivity.has("end-turn") && actor ? (
          <button type="button" onClick={() => props.onCommand({ kind: "startActivity", activity: "end-turn", actor, targets: [] })}>
            End Turn
          </button>
        ) : null}
      </div>
      <input
        value={text}
        placeholder="say something or /command"
        onChange={(ev) => setText(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter" && text.trim()) {
            props.onSlash(text);
            setText("");
          }
        }}
      />
    </footer>
  );
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

/** Activities without a dedicated control. Labels and kinds come from legalCommands. */
function extraCommands(byActivity: Map<string, LegalCommand[]>): LegalCommand[] {
  const dedicated = new Set(["strike", "stride", "step", "crawl", "stand", "power-attack", "end-turn"]);
  const out: LegalCommand[] = [];
  for (const [activity, cmds] of byActivity) {
    if (dedicated.has(activity)) {
      continue;
    }
    const cmd = cmds[0];
    if (cmd) {
      out.push(cmd);
    }
  }
  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

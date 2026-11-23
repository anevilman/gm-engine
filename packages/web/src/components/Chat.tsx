import { useEffect, useRef } from "react";
import { buildDebugBlocks, type TraceFrame } from "../debug-feed.ts";
import type { WireEvent } from "../model.ts";
import type { FeedItem } from "../projection.ts";

export function Chat(props: {
  items: FeedItem[];
  events?: WireEvent[];
  traces?: TraceFrame[];
  debug?: boolean;
  onToggleDebug?: () => void;
  onUndo: () => void;
  onDecide: (rootSeq: number, decisionId: string, optionId: string) => void;
  onCancel: () => void;
  paused: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const debug = props.debug === true;
  const events = props.events ?? [];
  const traces = props.traces ?? [];
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [props.items, events, traces, debug]);
  const blocks = debug ? buildDebugBlocks(events, traces, props.items) : [];
  return (
    <div className="chat-pane">
      <header className="chat-head">
        <span>Chat</span>
        <button type="button" aria-pressed={debug} onClick={props.onToggleDebug}>
          Debug
        </button>
      </header>
      <div
        className="feed"
        ref={scroller}
        onScroll={() => {
          const el = scroller.current;
          if (!el) {
            return;
          }
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {debug
          ? blocks.map((block) => {
              if (block.kind === "events") {
                return (
                  <div key={block.id}>
                    {block.lines.map((line, index) => (
                      <div key={`${block.id}-${index}`} className="debug-event">
                        {line}
                      </div>
                    ))}
                  </div>
                );
              }
              if (block.kind === "trace") {
                return (
                  <details key={block.id} className="trace-block">
                    <summary className={block.ok ? undefined : "reject"}>
                      {block.ok ? "trace" : "rejected"} {block.commandId}
                    </summary>
                    {block.lines.map((line, index) => (
                      <div
                        key={`${block.id}-${index}`}
                        className={line.reject ? "trace-line reject" : "trace-line"}
                        style={{ paddingLeft: line.depth * 12 }}
                      >
                        {line.text}
                      </div>
                    ))}
                  </details>
                );
              }
              return <FeedRow key={block.item.id} item={block.item} onUndo={props.onUndo} onDecide={props.onDecide} />;
            })
          : props.items.map((item) => <FeedRow key={item.id} item={item} onUndo={props.onUndo} onDecide={props.onDecide} />)}
        {props.paused ? (
          <div className="feed-item">
            <button type="button" onClick={props.onCancel}>
              Cancel action
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function FeedRow(props: {
  item: FeedItem;
  onUndo: () => void;
  onDecide: (rootSeq: number, decisionId: string, optionId: string) => void;
}) {
  const item = props.item;
  const badges = (
    <span className="muted">
      {" "}
      <span className="badge">{item.source}</span>
      {item.override ? <span className="badge warn">⚠</span> : null}
    </span>
  );
  if (item.kind === "say") {
    return (
      <div className="feed-item say">
        <span className="who">{item.speaker}:</span> {item.text}
        {badges}
      </div>
    );
  }
  if (item.kind === "narrate") {
    return (
      <div className="feed-item narrate">
        {item.text}
        {badges}
      </div>
    );
  }
  if (item.kind === "system") {
    return (
      <div className="feed-item system">
        {item.text}
        {badges}
      </div>
    );
  }
  if (item.kind === "reject") {
    return <div className="feed-item reject">{item.text}</div>;
  }
  if (item.kind === "decision") {
    return (
      <div className="feed-item">
        <div className="decision-card">
          <div>
            <b>Decision: {item.prompt}</b>
          </div>
          {item.rulesText ? <div className="muted">{item.rulesText}</div> : null}
          <div className="row">
            {item.options.map((option) => (
              <button key={option.id} type="button" onClick={() => props.onDecide(item.rootSeq, item.decisionId, option.id)}>
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }
  const whyTitle = item.why.map((mod) => `${mod.value >= 0 ? "+" : ""}${mod.value} ${mod.slug}`).join(", ");
  return (
    <div className="feed-item">
      <div className="roll-card" title={whyTitle}>
        <div>
          {item.label ? `${item.label} ` : ""}
          {item.formula} [{item.faces.join(",")}] = {item.total}
          {item.vs ? ` vs ${item.vs}` : ""}
          {item.degree ? ` ${item.degree}` : ""}
        </div>
        {item.damage ? (
          <div>
            {item.damage.amount} {item.damage.type ?? ""}
            {item.hp ? `  ${item.hp.before} → ${item.hp.after}` : ""}
            {item.dies ? "  dies" : ""}
          </div>
        ) : null}
        <Why why={item.why} />
        {item.undo ? (
          <button type="button" onClick={props.onUndo}>
            undo
          </button>
        ) : null}
        {badges}
      </div>
    </div>
  );
}

function Why(props: { why: { slug: string; value: number; source: string }[] }) {
  if (props.why.length === 0) {
    return null;
  }
  return (
    <details className="why">
      <summary>why</summary>
      {props.why.map((mod, i) => (
        <div key={`${mod.slug}-${i}`}>
          {mod.value >= 0 ? "+" : ""}
          {mod.value} {mod.slug} ({mod.source})
        </div>
      ))}
    </details>
  );
}

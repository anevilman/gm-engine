import { useState } from "react";
import type { GeneratorListing } from "../api.ts";
import type { Entity, MapNode, WorldState } from "../model.ts";
import { findWorldNode, projectWorldTree, type WorldTreeNode } from "../world-tree.ts";

export function WorldPanel(props: {
  world: WorldState | null;
  generators: GeneratorListing[];
  labels: Record<string, string>;
  onCreate: (generatorId: string, seed: string) => void;
  onLookup: (id: string) => void;
  selectedKey?: string | null;
}) {
  const [picked, setPicked] = useState("");
  const [seed, setSeed] = useState("");
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const generatorId = props.generators.some((row) => row.id === picked) ? picked : (props.generators[0]?.id ?? "");
  const selectedKey = props.selectedKey !== undefined ? props.selectedKey : pickedKey;

  if (!props.world) {
    return (
      <div className="world-panel">
        <p className="muted">Open or create a campaign in the bar above, then roll a world.</p>
      </div>
    );
  }

  const tree = projectWorldTree(props.world);
  const selected =
    selectedKey === null || selectedKey === undefined
      ? null
      : findWorldNode(tree.roots, selectedKey) ?? findWorldNode(tree.loose, selectedKey);

  function choose(node: WorldTreeNode) {
    setPickedKey(node.key);
    if (node.sourceGeneratorId) {
      props.onLookup(node.sourceGeneratorId);
    }
  }

  return (
    <div className="world-panel">
      <form
        className="world-create row"
        onSubmit={(event) => {
          event.preventDefault();
          if (generatorId) {
            props.onCreate(generatorId, seed.trim());
          }
        }}
      >
        <label>
          World generator
          <select value={generatorId} onChange={(event) => setPicked(event.target.value)}>
            {props.generators.length === 0 ? <option value="">None loaded</option> : null}
            {props.generators.map((row) => (
              <option key={row.id} value={row.id}>
                {`${row.label} (${row.license})`}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seed
          <input value={seed} placeholder="optional" onChange={(event) => setSeed(event.target.value)} />
        </label>
        <button type="submit" disabled={!props.world || !generatorId}>
          Create
        </button>
      </form>
      <div className="world-layout">
        <div className="world-tree">
          <div className="section-label">World</div>
          {flatten(tree.roots).map(({ node, depth }) => (
            <TreeButton key={node.key} node={node} depth={depth} current={node.key === selectedKey} onChoose={choose} />
          ))}
          <div className="section-label">Loose / unplaced</div>
          {tree.loose.length === 0 ? <p className="muted">None</p> : null}
          {flatten(tree.loose).map(({ node, depth }) => (
            <TreeButton key={node.key} node={node} depth={depth} current={node.key === selectedKey} onChoose={choose} />
          ))}
        </div>
        <Inspector world={props.world} node={selected} labels={props.labels} />
      </div>
    </div>
  );
}

function TreeButton(props: { node: WorldTreeNode; depth: number; current: boolean; onChoose: (node: WorldTreeNode) => void }) {
  const label = props.node.name.trim() ? props.node.name : "(unnamed)";
  return (
    <button
      type="button"
      className={`tree-node ${props.node.kind}`}
      style={{ paddingLeft: `${0.5 + props.depth * 0.9}rem` }}
      aria-current={props.current ? "true" : undefined}
      onClick={() => props.onChoose(props.node)}
    >
      {label}
    </button>
  );
}

function flatten(nodes: WorldTreeNode[], depth = 0): { node: WorldTreeNode; depth: number }[] {
  const rows: { node: WorldTreeNode; depth: number }[] = [];
  for (const node of nodes) {
    rows.push({ node, depth });
    rows.push(...flatten(node.children, depth + 1));
  }
  return rows;
}

function Inspector(props: { world: WorldState; node: WorldTreeNode | null; labels: Record<string, string> }) {
  if (!props.node) {
    return (
      <aside className="world-inspector">
        <div className="section-label">Inspector</div>
        <p className="muted">Select a node.</p>
      </aside>
    );
  }
  const node = props.node;
  if (node.kind === "pending") {
    const generatorId = node.sourceGeneratorId ?? "";
    return (
      <aside className="world-inspector">
        <div className="section-label">Inspector</div>
        <Field label="Name" value={node.name} />
        <Field label="Description" value="" />
        <Field label="Prompt" value="" />
        <Field label="Tags" value="" />
        <Field label="Visibility" value="" />
        <SourceLine id={generatorId} entry={null} labels={props.labels} />
      </aside>
    );
  }
  const record: MapNode | Entity | undefined = node.kind === "map" ? props.world.maps[node.refId] : props.world.entities[node.refId];
  return (
    <aside className="world-inspector">
      <div className="section-label">Inspector</div>
      <Field label="Name" value={record?.name ?? ""} />
      <Field label="Description" value={record?.description ?? ""} />
      <Field label="Prompt" value={record?.prompt ?? ""} />
      <Field label="Tags" value={(record?.generationTags ?? []).join(", ")} />
      <Field label="Visibility" value={record?.visibility ?? ""} />
      <SourceLine id={record?.sourceGeneratorId ?? ""} entry={record?.sourceEntryIndex ?? null} labels={props.labels} />
    </aside>
  );
}

function Field(props: { label: string; value: string }) {
  return (
    <p>
      <span className="muted">{props.label}</span> {props.value.trim() ? props.value : "(blank)"}
    </p>
  );
}

function SourceLine(props: { id: string; entry: number | null; labels: Record<string, string> }) {
  const label = props.id ? (props.labels[props.id] ?? props.id) : "(blank)";
  const entry = props.entry === null ? "(blank)" : String(props.entry);
  return (
    <p>
      <span className="muted">Source</span> {`${label} · entry ${entry}`}
    </p>
  );
}

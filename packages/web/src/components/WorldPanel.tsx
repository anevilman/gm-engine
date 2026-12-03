import { useState } from "react";
import type { GeneratorListing } from "../api.ts";
import type { Entity, FeatureAttribute, MapNode, WorldLink, WorldState } from "../model.ts";
import { findWorldNode, projectWorldTree, type WorldTreeNode } from "../world-tree.ts";

export type LinkingStatus = { running: boolean; done: number; total: number; error?: string };

export type DetailItemStatus = {
  running: boolean;
  id?: string;
  ok?: boolean;
  error?: string;
  name?: string;
  description?: string;
};

export function WorldPanel(props: {
  world: WorldState | null;
  generators: GeneratorListing[];
  labels: Record<string, string>;
  onCreate: (generatorId: string, seed: string) => void;
  onLookup: (id: string) => void;
  onLink?: () => void;
  linking?: LinkingStatus | null;
  onDetailItem?: (id: string) => void;
  detailItem?: DetailItemStatus | null;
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

  const world = props.world;
  const tree = projectWorldTree(world);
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
        <button type="submit" disabled={!generatorId}>
          Create
        </button>
        <button type="button" disabled={props.linking?.running === true} onClick={() => props.onLink?.()}>
          Link
        </button>
      </form>
      <PassProgress status={props.linking} runningLabel="Linking" doneLabel="Linked" />
      <div className="world-layout">
        <div className="world-tree">
          <div className="section-label">World</div>
          {flatten(tree.roots).map(({ node, depth }) => (
            <TreeButton
              key={node.key}
              world={world}
              node={node}
              depth={depth}
              current={node.key === selectedKey}
              detailItem={props.detailItem}
              onChoose={choose}
              onDetailItem={props.onDetailItem}
            />
          ))}
          <div className="section-label">Loose / unplaced</div>
          {tree.loose.length === 0 ? <p className="muted">None</p> : null}
          {flatten(tree.loose).map(({ node, depth }) => (
            <TreeButton
              key={node.key}
              world={world}
              node={node}
              depth={depth}
              current={node.key === selectedKey}
              detailItem={props.detailItem}
              onChoose={choose}
              onDetailItem={props.onDetailItem}
            />
          ))}
        </div>
        <Inspector world={world} node={selected} labels={props.labels} detailItem={props.detailItem} onDetailItem={props.onDetailItem} />
      </div>
    </div>
  );
}

function TreeButton(props: {
  world: WorldState;
  node: WorldTreeNode;
  depth: number;
  current: boolean;
  detailItem?: DetailItemStatus | null;
  onChoose: (node: WorldTreeNode) => void;
  onDetailItem?: (id: string) => void;
}) {
  const label = props.node.name.trim() ? props.node.name : "(unnamed)";
  const flags = props.node.flags?.length ? ` [${props.node.flags.join(", ")}]` : "";
  const detail = props.node.detail ? ` — ${props.node.detail}` : "";
  const busy = props.detailItem?.running === true && props.detailItem.id === props.node.refId;
  return (
    <div className="tree-row">
      <button
        type="button"
        className={`tree-node ${props.node.kind}`}
        style={{ paddingLeft: `${0.5 + props.depth * 0.9}rem` }}
        aria-current={props.current ? "true" : undefined}
        onClick={() => props.onChoose(props.node)}
      >
        {`${label}${flags}${detail}`}
      </button>
      {props.node.kind === "pending" ? null : (
        <DetailButton
          id={props.node.refId}
          detailed={hasDetailRecord(props.world, props.node)}
          busy={busy}
          disabled={props.detailItem?.running === true}
          onDetailItem={props.onDetailItem}
        />
      )}
    </div>
  );
}

function DetailButton(props: {
  id: string;
  detailed: boolean;
  busy: boolean;
  disabled: boolean;
  onDetailItem?: (id: string) => void;
}) {
  const label = props.busy ? "Detailing..." : props.detailed ? "Redetail" : "Detail";
  return (
    <button type="button" className="tree-detail" disabled={props.disabled} onClick={() => props.onDetailItem?.(props.id)}>
      {label}
    </button>
  );
}

function hasDetailRecord(world: WorldState, node: WorldTreeNode): boolean {
  const record = node.kind === "map" ? world.maps[node.refId] : world.entities[node.refId];
  return record?.detailReview !== undefined;
}

function PassProgress(props: { status?: LinkingStatus | null; runningLabel: string; doneLabel: string }) {
  const status = props.status;
  if (!status || (!status.running && status.total === 0 && !status.error)) {
    return null;
  }
  const line = status.running
    ? `${props.runningLabel} ${status.done} of ${status.total}`
    : `${props.doneLabel} ${status.done} of ${status.total}`;
  return <p className="muted link-progress">{status.error ? `${line} — ${status.error}` : line}</p>;
}

function flatten(nodes: WorldTreeNode[], depth = 0): { node: WorldTreeNode; depth: number }[] {
  const rows: { node: WorldTreeNode; depth: number }[] = [];
  for (const node of nodes) {
    rows.push({ node, depth });
    rows.push(...flatten(node.children, depth + 1));
  }
  return rows;
}

function Inspector(props: {
  world: WorldState;
  node: WorldTreeNode | null;
  labels: Record<string, string>;
  detailItem?: DetailItemStatus | null;
  onDetailItem?: (id: string) => void;
}) {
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
  const busy = props.detailItem?.running === true && props.detailItem.id === node.refId;
  return (
    <aside className="world-inspector">
      <div className="section-label">Inspector</div>
      <DetailButton
        id={node.refId}
        detailed={record?.detailReview !== undefined}
        busy={busy}
        disabled={props.detailItem?.running === true}
        onDetailItem={props.onDetailItem}
      />
      <DetailStatusLine status={props.detailItem} id={node.refId} />
      <Field label="Name" value={record?.name ?? ""} />
      <Field label="Description" value={record?.description ?? ""} />
      <Field label="Prompt" value={record?.prompt ?? ""} />
      <Field label="Tags" value={(record?.generationTags ?? []).join(", ")} />
      <Features features={record?.features} />
      <Field label="Visibility" value={record?.visibility ?? ""} />
      <Field label="Placement" value={placementText(record)} />
      <Field label="Details" value={detailText(record)} />
      <Links world={props.world} id={node.refId} />
      <SourceLine id={record?.sourceGeneratorId ?? ""} entry={record?.sourceEntryIndex ?? null} labels={props.labels} />
    </aside>
  );
}

function DetailStatusLine(props: { status?: DetailItemStatus | null; id: string }) {
  const status = props.status;
  if (!status || status.id !== props.id) {
    return null;
  }
  if (status.running) {
    return <p className="muted">{status.error ? `Detailing... ${status.error}` : "Detailing..."}</p>;
  }
  if (status.ok === false) {
    return <p className="muted">{status.error ?? "Detail failed"}</p>;
  }
  const summary = [status.name, status.description].filter((part) => part && part.trim().length > 0).join(" — ");
  return summary ? <p className="muted">{summary}</p> : null;
}

function Features(props: { features?: FeatureAttribute[] }) {
  const features = props.features ?? [];
  if (features.length === 0) {
    return null;
  }
  return (
    <div>
      <div className="section-label">Features</div>
      {features.map((feature) => (
        <p key={feature.id}>
          {`${feature.name}: ${feature.value}${feature.tags.length > 0 ? ` [${feature.tags.join(", ")}]` : ""}${feature.pinned === true ? " · pinned" : ""}`}
        </p>
      ))}
    </div>
  );
}

function detailText(record: MapNode | Entity | undefined): string {
  const review = record?.detailReview;
  if (!review) {
    return "";
  }
  const flags = [
    review.flag ?? "",
    ...(review.skipped ?? []).map((field) => `skipped ${field}`),
  ].filter((flag) => flag.length > 0);
  const head = flags.length > 0 ? `${flags.join(", ")}: ` : "";
  const model = review.model ? ` · ${review.model}` : "";
  const attempt = review.attempt === undefined ? "" : ` · attempt ${review.attempt}`;
  return `${head}${review.reason}${model}${attempt}${failureNote(review.failures)}`;
}

function placementText(record: MapNode | Entity | undefined): string {
  const review = record?.linkReview;
  if (!review) {
    return "";
  }
  const flags = [review.fallback ? "fallback" : "", review.flag ?? ""].filter((flag) => flag.length > 0);
  const head = flags.length > 0 ? `${flags.join(", ")}: ` : "";
  return `${head}${review.reason}${failureNote(review.failures)}`;
}

function Links(props: { world: WorldState; id: string }) {
  const links = (props.world.links ?? []).filter((link) => link.sourceId === props.id);
  if (links.length === 0) {
    return (
      <p>
        <span className="muted">Links</span> (blank)
      </p>
    );
  }
  return (
    <div>
      <div className="section-label">Links</div>
      {links.map((link) => (
        <p key={link.id}>{linkLine(link)}</p>
      ))}
    </div>
  );
}

function linkLine(link: WorldLink): string {
  const flags = link.fallback ? " fallback" : "";
  return `${link.type} → ${link.targetId}${flags}: ${link.reason}${failureNote(link.failures)}`;
}

function failureNote(failures: { attempt: number; kind: string }[] | undefined): string {
  if (!failures || failures.length === 0) {
    return "";
  }
  return ` [${failures.map((row) => `${row.attempt} ${row.kind}`).join(", ")}]`;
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

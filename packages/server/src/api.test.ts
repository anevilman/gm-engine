import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installTestFixtures, restoreTestFixtures } from "../../core/src/__fixtures__/with-test-activities.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, createHandler } from "./handler.ts";

const notice = "NOTICE LINE FOR TEST";
const homepage = "<html><body><pre>{{NOTICE}}</pre><a href=\"#legal\">Legal</a></body></html>";

function handlerFor(tmp: string) {
  return createHandler({
    dataDir: tmp,
    version: "0.0.0",
    homepageHtml: homepage,
    noticeText: notice,
  });
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function envelope(command: unknown, cmdId: string, source: "player" | "ai" = "player") {
  if (source === "ai") {
    return {
      cmdId,
      source,
      actor: { kind: "ai", agent: "director" },
      command,
    };
  }
  return {
    cmdId,
    source,
    actor: { kind: "player", playerId: "local" },
    visibility: "all",
    command,
  };
}

beforeAll(() => installTestFixtures());
afterAll(() => restoreTestFixtures());

describe("campaign command API", () => {
  test("lists, branches, runs commands, undoes, and rewinds", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-api-"));
    const handler = handlerFor(tmp);
    const createdRes = await handler(
      new Request("http://127.0.0.1/api/campaigns", {
        method: "POST",
        body: JSON.stringify({ name: "Table" }),
      }),
    );
    expect(createdRes.status).toBe(201);
    const created = await bodyOf(createdRes);
    const id = created["id"] as string;

    const list = await bodyOf(await handler(new Request("http://127.0.0.1/api/campaigns")));
    const campaigns = list["campaigns"] as { id: string; name: string }[];
    expect(campaigns.some((campaign) => campaign.id === id && campaign.name === "Table")).toBe(true);

    const debug = await handler(new Request("http://127.0.0.1/debug"));
    expect(debug.status).toBe(200);
    expect(await debug.text()).toContain(notice);

    const sayRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "say", speaker: "gm", text: "hello" }, "say1")),
      }),
    );
    expect(sayRes.status).toBe(200);
    const said = await bodyOf(sayRes);
    expect(said["ok"]).toBe(true);
    const saidEvents = said["events"] as { patches: unknown[]; command: { type: string } }[];
    expect(saidEvents[0]?.patches).toEqual([]);
    expect(saidEvents[0]?.command.type).toBe("say");

    const aiRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "say", speaker: "gm", text: "no" }, "ai1", "ai")),
      }),
    );
    expect(aiRes.status).toBe(403);

    const mapRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(
          envelope({ kind: "createMap", parentId: "world", name: "Town", mapKind: "settlement" }, "town"),
        ),
      }),
    );
    expect(mapRes.status).toBe(200);

    const spawnRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(
          envelope(
            {
              kind: "spawnEntity",
              from: { freeform: { name: "Ada", kind: "pc" } },
              at: { kind: "map", mapId: "map_town" },
            },
            "ada",
          ),
        ),
      }),
    );
    expect(spawnRes.status).toBe(200);

    const fieldRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(
          envelope(
            {
              kind: "override",
              inner: { kind: "setField", id: "ent_ada", path: "fields.hp.current", value: 4 },
            },
            "hp",
          ),
        ),
      }),
    );
    expect(fieldRes.status).toBe(200);
    const field = await bodyOf(fieldRes);
    const fieldState = field["state"] as { entities: Record<string, { fields: { hp: { current: number } } }> };
    expect(fieldState.entities["ent_ada"]?.fields.hp.current).toBe(4);

    const eventsRes = await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/events?after=0`));
    const eventsBody = await bodyOf(eventsRes);
    const events = eventsBody["events"] as { seq: number }[];
    expect(events.length).toBeGreaterThanOrEqual(3);

    const undoRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "undo" }, "undo1")),
      }),
    );
    expect(undoRes.status).toBe(200);
    const undone = await bodyOf(undoRes);
    expect(undone["resync"]).toBe(true);
    const afterUndo = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/events?after=0`)));
    const remaining = afterUndo["events"] as { seq: number; command: { type: string } }[];
    expect(remaining.some((event) => event.command.type === "setField" || event.command.type === "override")).toBe(false);

    const rewindRes = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(envelope({ kind: "rewind", toSeq: 1 }, "rw")),
      }),
    );
    expect(rewindRes.status).toBe(200);
    const rewound = await bodyOf(rewindRes);
    expect(rewound["resync"]).toBe(true);
    const afterRewind = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/events?after=0`)));
    expect((afterRewind["events"] as { seq: number }[]).map((event) => event.seq)).toEqual([1]);

    const branchRes = await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/branch`, { method: "POST" }));
    expect(branchRes.status).toBe(201);
    const branched = await bodyOf(branchRes);
    const branchId = branched["id"] as string;
    const branchEvents = await bodyOf(
      await handler(new Request(`http://127.0.0.1/api/campaigns/${branchId}/events?after=0`)),
    );
    expect((branchEvents["events"] as unknown[]).length).toBe(1);

    const slashRoll = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/slash`, {
        method: "POST",
        body: JSON.stringify({ text: "/roll 2d6+3", playerId: "local" }),
      }),
    );
    expect(slashRoll.status).toBe(200);
    const slashBody = await bodyOf(slashRoll);
    expect(slashBody["ok"]).toBe(true);

    const missing = await handler(new Request("http://127.0.0.1/api/campaigns/missing/state"));
    expect(missing.status).toBe(404);
    const bad = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: "{",
      }),
    );
    expect(bad.status).toBe(400);
  });

  test("websocket pushes new events and asks clients to resync on undo", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-ws-"));
    const app = createApp({
      dataDir: tmp,
      version: "0.0.0",
      homepageHtml: homepage,
      noticeText: notice,
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (req, bunServer) => app.fetch(req, bunServer),
      websocket: app.websocket,
    });
    const messages: { type?: string; events?: { seq: number }[] }[] = [];
    const waiters: ((message: { type?: string; events?: { seq: number }[] }) => void)[] = [];
    function nextMessage() {
      const queued = messages.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise<{ type?: string; events?: { seq: number }[] }>((resolve) => {
        waiters.push(resolve);
      });
    }
    try {
      const created = (await (
        await fetch(`http://127.0.0.1:${server.port}/api/campaigns`, {
          method: "POST",
          body: JSON.stringify({ name: "Live" }),
        })
      ).json()) as { id: string };
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/campaigns/${created.id}/ws`);
      ws.onmessage = (ev) => {
        const message = JSON.parse(String(ev.data)) as { type?: string; events?: { seq: number }[] };
        const waiter = waiters.shift();
        if (waiter) {
          waiter(message);
        } else {
          messages.push(message);
        }
      };
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => resolve());
        ws.addEventListener("error", () => reject(new Error("websocket failed")));
      });
      ws.send(JSON.stringify({ type: "sync", after: 0 }));
      const synced = await nextMessage();
      expect(synced.type).toBe("events");
      expect(synced.events).toEqual([]);

      const say = await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${created.id}/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope({ kind: "say", speaker: "gm", text: "on the wire" }, "live")),
      });
      expect(say.status).toBe(200);
      const pushed = await nextMessage();
      expect(pushed.type).toBe("events");
      expect(pushed.events?.[0]?.seq).toBe(1);

      const undo = await fetch(`http://127.0.0.1:${server.port}/api/campaigns/${created.id}/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope({ kind: "undo" }, "liveundo")),
      });
      expect(undo.status).toBe(200);
      const resync = await nextMessage();
      expect(resync.type).toBe("resync");
      ws.close();
    } finally {
      server.stop(true);
      app.close();
    }
  });

  test("slash check and effective breakdown include frightened", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-slash-"));
    const handler = handlerFor(tmp);
    const created = await bodyOf(
      await handler(new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "S" }) })),
    );
    const id = created["id"] as string;
    expect(
      (
        await handler(
          new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
            method: "POST",
            body: JSON.stringify(
              envelope(
                {
                  kind: "spawnEntity",
                  from: { freeform: { name: "Fighter", kind: "pc", fields: { perception: 7 } } },
                  at: { kind: "map", mapId: "world" },
                },
                "fgt",
              ),
            ),
          }),
        )
      ).status,
    ).toBe(200);
    const fx = await handler(
      new Request(`http://127.0.0.1/api/campaigns/${id}/slash`, {
        method: "POST",
        body: JSON.stringify({
          text:
            '/addEffect fighter {"slug":"status-drop","kind":"other","value":2,"duration":{"kind":"unlimited"},"hooks":[{"kind":"modifier","mod":{"slug":"status-drop","type":"status","selector":"all-checks","value":-2}}]}',
          playerId: "local",
        }),
      }),
    );
    expect(fx.status).toBe(200);
    const check = await bodyOf(
      await handler(
        new Request(`http://127.0.0.1/api/campaigns/${id}/slash`, {
          method: "POST",
          body: JSON.stringify({ text: "/rollCheck fighter perception dc 15", playerId: "local" }),
        }),
      ),
    );
    expect(check["ok"]).toBe(true);
    const events = check["events"] as { dice?: { modifiers?: { source?: string; value?: number }[] }[] }[];
    expect(events[0]?.dice?.[0]?.modifiers?.some((mod) => mod.value === -2)).toBe(true);
    const stats = await bodyOf(await handler(new Request(`http://127.0.0.1/api/campaigns/${id}/effective/ent_fgt`)));
    const perception = (stats["stats"] as { perception?: { value: number; applied: { from: string; value: number }[] } }).perception;
    expect(perception?.applied.some((mod) => mod.value === -2)).toBe(true);
  });

  test("paused action survives handler restart on the same data dir", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "gm-restart-"));
    const first = handlerFor(tmp);
    const created = await bodyOf(
      await first(new Request("http://127.0.0.1/api/campaigns", { method: "POST", body: JSON.stringify({ name: "R" }) })),
    );
    const id = created["id"] as string;
    const spawn = await first(
      new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
        method: "POST",
        body: JSON.stringify(
          envelope(
            {
              kind: "spawnEntity",
              from: {
                freeform: {
                  name: "Caster",
                  kind: "creature",
                  fields: { spellcasting: { attack: 7, dc: 17 }, shield: { hardness: 5, hp: { current: 20, max: 20 } } },
                },
              },
              at: { kind: "map", mapId: "world" },
            },
            "c",
          ),
        ),
      }),
    );
    expect(spawn.status).toBe(200);
    const paused = await bodyOf(
      await first(
        new Request(`http://127.0.0.1/api/campaigns/${id}/commands`, {
          method: "POST",
          body: JSON.stringify(envelope({ kind: "startActivity", activity: "test-ruling", actor: "ent_c", targets: [] }, "r")),
        }),
      ),
    );
    expect(paused["ok"]).toBe(true);
    const pending = (paused["state"] as { pending: { paused: { activityId: string; decision: { id: string } } } }).pending;
    expect(pending).toBeTruthy();
    const second = handlerFor(tmp);
    const state = await bodyOf(await second(new Request(`http://127.0.0.1/api/campaigns/${id}/state`)));
    expect((state as { pending: { paused: { activityId: string } } }).pending.paused.activityId).toBe(pending.paused.activityId);
    const atoms = await bodyOf(
      await second(
        new Request(`http://127.0.0.1/api/campaigns/${id}/slash`, {
          method: "POST",
          body: JSON.stringify({
            text: `/resolveDecision [{"kind":"heal","params":{"target":"ent_c","amount":1}}]`,
            playerId: "local",
          }),
        }),
      ),
    );
    expect(atoms["ok"]).toBe(true);
    const after = await bodyOf(await second(new Request(`http://127.0.0.1/api/campaigns/${id}/state`)));
    expect((after as { pending: unknown }).pending).toBeNull();
  });
});

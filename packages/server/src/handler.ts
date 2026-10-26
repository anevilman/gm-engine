import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createCampaignFile } from "@gm-engine/store";
import { renderHomepage } from "./html.ts";

const CreateCampaignBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
  })
  .strict();

export type HandlerOpts = {
  dataDir: string;
  version: string;
  homepageHtml: string;
  noticeText: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function createHandler(opts: HandlerOpts): (req: Request) => Response | Promise<Response> {
  const campaignsRoot = join(opts.dataDir, "campaigns");
  mkdirSync(campaignsRoot, { recursive: true });

  return async (req) => {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/") {
      const html = renderHomepage(opts.homepageHtml, opts.noticeText);
      return new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (req.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, version: opts.version, dataDir: opts.dataDir });
    }
    if (req.method === "POST" && url.pathname === "/api/campaigns") {
      let parsed: z.infer<typeof CreateCampaignBody> = {};
      const text = await req.text();
      if (text.trim().length > 0) {
        let raw: unknown;
        try {
          raw = JSON.parse(text) as unknown;
        } catch {
          return json({ ok: false, error: "invalid json" }, 400);
        }
        const body = CreateCampaignBody.safeParse(raw);
        if (!body.success) {
          return json({ ok: false, error: "invalid body" }, 400);
        }
        parsed = body.data;
      }
      const id = crypto.randomUUID();
      const created = createCampaignFile(campaignsRoot, id, parsed.name ?? "Untitled");
      return json({ id: created.id, path: created.path }, 201);
    }
    return new Response("Not Found", { status: 404 });
  };
}

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createLmStudioPort, lmStudioConfig } from "@gm-engine/ai";
import { VERSION } from "@gm-engine/core";
import ui from "../../web/index.html";
import debugHtml from "../../web/debug.html" with { type: "text" };
import noticeText from "../../../NOTICE" with { type: "text" };
import { fallbackPortWarning, parseArgs, USAGE } from "./args.ts";
import { resolveDataDir } from "./data-dir.ts";
import { createApp } from "./handler.ts";
import { importedText, publicUrl } from "./html.ts";
import { openBrowser } from "./open-browser.ts";

export type StartedServer = {
  url: string;
  port: number;
  dataDir: string;
  stop: () => void;
};

function htmlBundle(value: unknown): object | undefined {
  if (typeof value === "object" && value !== null) {
    return value;
  }
  return undefined;
}

function listen(hostname: string, port: number, app: ReturnType<typeof createApp>, bundle?: object) {
  if (bundle) {
    return Bun.serve({
      hostname,
      port,
      routes: { "/": bundle as never },
      fetch: (req, server) => app.fetch(req, server),
      websocket: app.websocket,
    });
  }
  return Bun.serve({
    hostname,
    port,
    fetch: (req, server) => app.fetch(req, server),
    websocket: app.websocket,
  });
}

export function startServer(argv: readonly string[] = process.argv): StartedServer {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    process.exit(0);
  }

  const dataDir = resolveDataDir({
    override: opts.dataDir,
    platform: process.platform,
    env: process.env,
    home: homedir(),
  });
  mkdirSync(join(dataDir, "campaigns"), { recursive: true });

  const hostname = opts.lan ? "0.0.0.0" : "127.0.0.1";
  const bundle = htmlBundle(ui);
  const app = createApp({
    dataDir,
    version: VERSION,
    homepageHtml: typeof ui === "string" ? ui : "",
    debugHtml: importedText(debugHtml),
    noticeText: importedText(noticeText),
    allowAnyOrigin: !opts.lan,
    allowedOrigins: opts.allowedOrigins,
    modelPort: createLmStudioPort(lmStudioConfig(process.env)),
  });

  let server: ReturnType<typeof listen>;
  try {
    server = listen(hostname, opts.port, app, bundle);
  } catch (err) {
    if (opts.portExplicit && opts.port !== 0) {
      throw err;
    }
    console.warn(fallbackPortWarning(opts.port));
    server = listen(hostname, 0, app, bundle);
  }

  const port = server.port;
  if (typeof port !== "number") {
    server.stop(true);
    app.close();
    throw new Error("failed to bind a port");
  }
  const url = publicUrl(hostname, port);
  console.log(`listening ${url}`);
  console.log(`data dir: ${dataDir}`);

  if (!opts.noBrowser) {
    openBrowser(url);
  }

  return {
    url,
    port,
    dataDir,
    stop: () => {
      server.stop(true);
      app.close();
    },
  };
}

if (import.meta.main) {
  try {
    startServer(process.argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  }
}

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "../../..");
const mainPath = join(repoRoot, "packages/server/src/main.ts");

async function readUntilListening(proc: Bun.Subprocess): Promise<string> {
  const stdout = proc.stdout;
  if (typeof stdout === "number" || !stdout) {
    throw new Error("stdout is not a stream");
  }
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const result = await Promise.race([
      reader.read(),
      new Promise<undefined>((resolve) => setTimeout(resolve, remaining)),
    ]);
    if (!result || result.done) {
      break;
    }
    buf += decoder.decode(result.value);
    const match = buf.match(/listening (https?:\/\/\S+)/);
    if (match?.[1]) {
      return match[1];
    }
  }
  throw new Error(`server did not print a listening URL\n${buf}`);
}

test(
  "spawned server health + create campaign",
  async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "gm-engine-int-"));
    const proc = Bun.spawn({
      cmd: [process.execPath, mainPath, "--no-browser", "--port", "0", "--data-dir", dataDir],
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const url = await readUntilListening(proc);
      const healthRes = await fetch(`${url}/health`);
      expect(healthRes.ok).toBe(true);
      const health = (await healthRes.json()) as { ok: boolean; version: string; dataDir: string };
      expect(health.ok).toBe(true);
      expect(health.dataDir).toBe(dataDir);

      const createRes = await fetch(`${url}/api/campaigns`, { method: "POST" });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as { id: string; path: string };
      expect(existsSync(created.path)).toBe(true);
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
  },
  { timeout: 20_000 },
);

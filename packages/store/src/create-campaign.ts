import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/** Minimal campaign file so CI can smoke-test creation. Full schema is M1. */
export function createCampaignFile(
  campaignsRoot: string,
  id: string,
  name = "Untitled",
): { id: string; path: string } {
  const dir = join(campaignsRoot, id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "campaign.sqlite");
  const db = new Database(path);
  try {
    db.run("create table if not exists campaign (id text primary key not null, name text not null, created_at text not null)");
    db.run("insert into campaign (id, name, created_at) values (?, ?, ?)", [
      id,
      name,
      new Date().toISOString(),
    ]);
  } finally {
    db.close();
  }
  return { id, path };
}

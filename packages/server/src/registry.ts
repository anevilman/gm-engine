import { existsSync } from "node:fs";
import { join } from "node:path";
import { CampaignStore, listCampaignFiles } from "@gm-engine/store";

const CAMPAIGN_ID = /^[A-Za-z0-9_-]+$/;

export class CampaignRegistry {
  private readonly openStores = new Map<string, CampaignStore>();

  constructor(readonly campaignsRoot: string) {}

  create(name: string): { id: string; path: string } {
    const id = crypto.randomUUID();
    const store = CampaignStore.create(this.campaignsRoot, id, name);
    this.openStores.set(id, store);
    return { id, path: store.filePath };
  }

  get(id: string): CampaignStore | undefined {
    if (!CAMPAIGN_ID.test(id)) {
      return undefined;
    }
    const cached = this.openStores.get(id);
    if (cached) {
      return cached;
    }
    if (!existsSync(join(this.campaignsRoot, id, "campaign.sqlite"))) {
      return undefined;
    }
    const store = CampaignStore.open(this.campaignsRoot, id);
    this.openStores.set(id, store);
    return store;
  }

  list(): { id: string; name: string; path: string }[] {
    return listCampaignFiles(this.campaignsRoot);
  }

  branch(id: string): { id: string; path: string } | undefined {
    const store = this.get(id);
    if (!store) {
      return undefined;
    }
    const newId = crypto.randomUUID();
    const created = store.branch(newId);
    const copy = CampaignStore.open(this.campaignsRoot, newId);
    this.openStores.set(newId, copy);
    return created;
  }

  close(): void {
    for (const store of this.openStores.values()) {
      store.close();
    }
    this.openStores.clear();
  }
}

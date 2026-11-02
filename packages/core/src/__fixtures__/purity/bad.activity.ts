import { readFileSync } from "fs";
import { CampaignStore } from "../../../../store/src/campaign-store.ts";
import { defineActivity } from "../../rules/activity-def.ts";
import type { ActivityKind } from "../../types.ts";

let counter = 0;

export default defineActivity({
  kind: "bad-purity" as ActivityKind,
  run() {
    counter += 1;
    void readFileSync;
    void CampaignStore;
    void Math.random();
    void new Date();
    void setTimeout(() => undefined, 0);
    return { done: true };
  },
});

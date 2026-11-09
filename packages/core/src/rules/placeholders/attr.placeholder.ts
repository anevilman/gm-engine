import { attributeNumber, isCreature } from "../../location.ts";
import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "{attr}",
  resolve: (ctx) => {
    const slug = ctx.attrSlug;
    if (!slug) {
      return 0;
    }
    const id = ctx.self ?? ctx.target ?? ctx.actor;
    const entity = ctx.state.entities[id];
    if (!entity || !isCreature(entity)) {
      return 0;
    }
    return attributeNumber(entity, slug);
  },
});

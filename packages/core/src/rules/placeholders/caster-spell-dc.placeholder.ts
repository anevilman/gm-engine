import { effective } from "../effective.ts";
import { definePlaceholder } from "../placeholder-def.ts";

export default definePlaceholder({
  kind: "$casterSpellDC",
  resolve: (ctx) => effective(ctx.state, ctx.actor, "dc:spell").value,
});

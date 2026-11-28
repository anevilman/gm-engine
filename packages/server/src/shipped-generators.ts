import embedded from "../../content/generators/embedded.json" with { type: "json" };
import { buildGeneratorCatalog, type GeneratorCatalog } from "@gm-engine/core";

interface EmbeddedDoc {
  file: string;
  text: string;
}

let cached: GeneratorCatalog | undefined;

/** Shipped tables, compiled into the exe via the JSON import. */
export function shippedGeneratorCatalog(): GeneratorCatalog {
  if (cached) {
    return cached;
  }
  const docs = embedded as EmbeddedDoc[];
  const built = buildGeneratorCatalog(docs.map((doc) => ({ text: doc.text, file: doc.file })));
  if (!built.ok) {
    const where = built.generatorId || built.file || "generators";
    throw new Error(`${where}:${built.line}: ${built.detail}`);
  }
  cached = built.catalog;
  return cached;
}

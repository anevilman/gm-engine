import { z } from "zod";

const PublicationSchema = z
  .object({
    license: z.string().optional(),
    remaster: z.boolean().optional(),
  })
  .passthrough();

const FoundryDocSchema = z
  .object({
    name: z.string().optional(),
    type: z.string().optional(),
    system: z
      .object({
        publication: PublicationSchema.optional(),
        details: z
          .object({
            publication: PublicationSchema.optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type GateResult =
  | { accept: true }
  | { accept: false; reasons: string[] };

function publicationOf(doc: unknown): { license?: string; remaster?: boolean } | undefined {
  const parsed = FoundryDocSchema.safeParse(doc);
  if (!parsed.success) {
    return undefined;
  }
  const system = parsed.data.system;
  if (system?.publication) {
    return system.publication;
  }
  if (system?.details?.publication) {
    return system.details.publication;
  }
  return undefined;
}

/**
 * Accept a Foundry document only when publication.license is ORC and remaster is true.
 * Items store this at system.publication; actors at system.details.publication.
 * Rejected docs return skip reasons for the import report.
 */
export function orcImportGate(doc: unknown): GateResult {
  const pub = publicationOf(doc);
  const reasons: string[] = [];
  if (pub?.license !== "ORC") {
    reasons.push(`license is ${pub?.license ?? "missing"}, expected ORC`);
  }
  if (pub?.remaster !== true) {
    reasons.push(`remaster is ${String(pub?.remaster ?? "missing")}, expected true`);
  }
  if (reasons.length > 0) {
    return { accept: false, reasons };
  }
  return { accept: true };
}

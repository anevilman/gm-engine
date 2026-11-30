import type { DetailFailure, DetailReview } from "../types.ts";

/** Stored review for a detail-pass decision. Omitted fields stay off the object. */
export function detailReview(input: {
  reason: string;
  model?: string;
  attempt?: number;
  flag?: "nameCollision";
  skipped?: readonly ("name" | "description")[];
  failures?: readonly DetailFailure[];
}): DetailReview {
  const review: DetailReview = { reason: input.reason };
  if (input.model) {
    review.model = input.model;
  }
  if (input.attempt !== undefined) {
    review.attempt = input.attempt;
  }
  if (input.flag) {
    review.flag = input.flag;
  }
  if (input.skipped && input.skipped.length > 0) {
    const skipped: ("name" | "description")[] = [];
    for (const field of input.skipped) {
      if (!skipped.includes(field)) {
        skipped.push(field);
      }
    }
    review.skipped = skipped;
  }
  if (input.failures && input.failures.length > 0) {
    review.failures = input.failures.map((row) => ({ attempt: row.attempt, kind: row.kind }));
  }
  return review;
}

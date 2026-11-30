import type { LinkFailure, LinkReview } from "../types.ts";

/** Stored review for a linking decision. Omitted fields stay off the object. */
export function linkReview(input: {
  reason: string;
  model?: string;
  attempt?: number;
  fallback?: boolean;
  flag?: "noCandidate";
  failures?: readonly LinkFailure[];
}): LinkReview {
  const review: LinkReview = { reason: input.reason };
  if (input.model) {
    review.model = input.model;
  }
  if (input.attempt !== undefined) {
    review.attempt = input.attempt;
  }
  if (input.fallback) {
    review.fallback = true;
  }
  if (input.flag) {
    review.flag = input.flag;
  }
  if (input.failures && input.failures.length > 0) {
    review.failures = input.failures.map((row) => ({ attempt: row.attempt, kind: row.kind }));
  }
  return review;
}

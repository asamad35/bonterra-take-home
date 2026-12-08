import * as z from 'zod/v4';

// Pieces shared by the five read tools: the input fields and the paging rule of
// spec/tools/00-common.md (Input rules, List tools).

/** Records per page of every list tool. A server constant, never an input. */
export const PAGE_SIZE = 20;

const MAX_OFFSET = 10000;
const OFFSET_PROBLEM = `must be an integer from 0 to ${MAX_OFFSET}`;

/**
 * A string field. It is trimmed first and its length is checked after (00-common.md → Input rules).
 * `.trim()` only rewrites the value, so the schema re-parses its own output unchanged.
 */
function trimmedString(maxLength: number) {
  return z
    .string({ error: (issue) => (issue.input === undefined ? 'is required' : 'must be a string') })
    .trim()
    .min(1, { error: 'must be at least 1 character' })
    .max(maxLength, { error: `must be at most ${maxLength} characters` });
}

/** `name` of `list_participants` and `list_funds`: optional, 1 to 100 characters. */
export const nameFilterField = trimmedString(100).optional();

/** An id of a record (`request_id`, `fund_id`, `participant_id`): 1 to 64 characters. */
export const idField = trimmedString(64);

/** `offset` of every list tool: how many matching records to skip. 0 to 10000, default 0. */
export const offsetField = z
  .number({ error: OFFSET_PROBLEM })
  .int({ error: OFFSET_PROBLEM })
  .min(0, { error: OFFSET_PROBLEM })
  .max(MAX_OFFSET, { error: OFFSET_PROBLEM })
  .default(0);

/**
 * A list query fetches one row more than a page (`LIMIT PAGE_SIZE + 1`). This keeps the page and
 * tells whether the extra row existed, which is `has_more`.
 */
export function toPage<T>(rows: readonly T[]): { items: T[]; hasMore: boolean } {
  return { items: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}

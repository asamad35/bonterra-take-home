import * as z from 'zod/v4';
import { REQUEST_SELECT, formatRequest, requestObjectSchema, type RequestRow } from '../core/format.js';
import type { ToolDefinition } from './types.js';
import { PAGE_SIZE, idField, offsetField, toPage } from './read-common.js';

// Tool 8, spec/tools/08-list-requests.md. Requirements: ROLE-1, REQ-5, TENANT-1.

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAID'] as const;

const inputSchema = z.strictObject({
  status: z.enum(STATUSES, { error: `must be one of ${STATUSES.join(', ')}` }).optional(),
  fund_id: idField.optional(),
  participant_id: idField.optional(),
  offset: offsetField,
});

const outputSchema = z.strictObject({
  requests: z.array(requestObjectSchema),
  has_more: z.boolean(),
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export const listRequestsTool: ToolDefinition<Input, Output> = {
  name: 'list_requests',
  description:
    'List assistance requests in your nonprofit, newest first. Optionally filter by `status` (PENDING, APPROVED, REJECTED, PAID), `fund_id` or `participant_id`; filters can be combined. Returns up to 20. If `has_more` is true, call again with `offset` increased by 20 to see the next ones, or add a filter. Program managers typically list PENDING requests; finance staff list APPROVED requests.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema,
  outputSchema,
  handler: ({ db, caller }, input) => {
    // The nonprofit condition is always applied, whatever the filters are (TENANT-1). A `fund_id`
    // or `participant_id` of another nonprofit therefore matches nothing, and reveals nothing.
    const conditions = ['r.nonprofit_id = ?'];
    const params: Array<string | number> = [caller.nonprofitId];
    if (input.status !== undefined) {
      conditions.push('r.status = ?');
      params.push(input.status);
    }
    if (input.fund_id !== undefined) {
      conditions.push('r.fund_id = ?');
      params.push(input.fund_id);
    }
    if (input.participant_id !== undefined) {
      conditions.push('r.participant_id = ?');
      params.push(input.participant_id);
    }

    // `r.id` is the tie-breaker: the order is the same on every call, so pages never overlap.
    const rows = db
      .prepare<Array<string | number>, RequestRow>(
        `${REQUEST_SELECT} WHERE ${conditions.join(' AND ')} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, PAGE_SIZE + 1, input.offset);

    const { items, hasMore } = toPage(rows);
    return { requests: items.map(formatRequest), has_more: hasMore };
  },
};

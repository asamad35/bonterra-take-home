import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';
import { PAGE_SIZE, nameFilterField, offsetField, toPage } from './read-common.js';

// Tool 2, spec/tools/02-list-funds.md. Requirements: ROLE-1, TENANT-1, SYS-5.
// No money here: a fund's totals are the job of get_funding_summary.

const inputSchema = z.strictObject({
  name: nameFilterField,
  offset: offsetField,
});

const outputSchema = z.strictObject({
  funds: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  has_more: z.boolean(),
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;
type FundNameRow = Output['funds'][number];

export const listFundsTool: ToolDefinition<Input, Output> = {
  name: 'list_funds',
  description:
    "List funds in your nonprofit. Optionally pass `name` to keep only those whose name contains it. Returns up to 20, ordered by name. If `has_more` is true, call again with `offset` increased by 20, or pass a longer `name`. Use this to get a `fund_id` before creating a request. For a fund's money (allocation, committed, paid, available), call `get_funding_summary`.",
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema,
  outputSchema,
  handler: ({ db, caller }, input) => {
    // The nonprofit condition comes first and is always there (TENANT-1).
    const conditions = ['nonprofit_id = ?'];
    const params: Array<string | number> = [caller.nonprofitId];
    if (input.name !== undefined) {
      // Plain-text match, ASCII case-insensitive: `%` and `_` mean nothing here.
      conditions.push('instr(lower(name), lower(?)) > 0');
      params.push(input.name);
    }

    const rows = db
      .prepare<Array<string | number>, FundNameRow>(
        `SELECT id, name FROM funds WHERE ${conditions.join(' AND ')} ORDER BY name, id LIMIT ? OFFSET ?`,
      )
      .all(...params, PAGE_SIZE + 1, input.offset);

    const { items, hasMore } = toPage(rows);
    return { funds: items, has_more: hasMore };
  },
};

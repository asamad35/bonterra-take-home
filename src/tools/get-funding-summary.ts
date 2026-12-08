import * as z from 'zod/v4';
import { ToolError } from '../core/errors.js';
import { formatFund, fundSummarySchema, type FundRow } from '../core/format.js';
import type { ToolDefinition } from './types.js';
import { idField } from './read-common.js';

// Tool 9, spec/tools/09-get-funding-summary.md. Requirements: ROLE-1, FUND-1, FUND-8, TENANT-1, TENANT-2.

const inputSchema = z.strictObject({
  fund_id: idField,
});

const outputSchema = z.strictObject({
  fund: fundSummarySchema,
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export const getFundingSummaryTool: ToolDefinition<Input, Output> = {
  name: 'get_funding_summary',
  description:
    'Get the funding summary of one fund in your nonprofit: total allocation, committed (approved but not yet paid), paid, and available (what can still be approved). Amounts are in US dollars. Get `fund_id` from `list_funds`.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema,
  outputSchema,
  handler: ({ db, caller }, input) => {
    // The totals are read from the fund row; the approval and payment transactions keep them
    // equal to the fund's requests (FUND-7).
    const row = db
      .prepare<[string, string], FundRow>(
        'SELECT id, name, allocation_cents, committed_cents, paid_cents FROM funds WHERE id = ? AND nonprofit_id = ?',
      )
      .get(input.fund_id, caller.nonprofitId);

    // A fund of another nonprofit gives the same answer as an id that does not exist (TENANT-2).
    if (row === undefined) {
      throw new ToolError('NOT_FOUND', 'Fund not found');
    }
    return { fund: formatFund(row) };
  },
};

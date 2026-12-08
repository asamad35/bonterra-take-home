import * as z from 'zod/v4';
import type { Db } from '../db/connection.js';
import { ToolError } from '../core/errors.js';
import {
  REQUEST_SELECT,
  formatFund,
  formatRequest,
  fundSummarySchema,
  nowIso,
  requestObjectSchema,
  type FundRow,
  type RequestRow,
} from '../core/format.js';
import { formatCents } from '../core/money.js';
import type { ToolContext, ToolDefinition } from './types.js';

// spec/tools/04-approve-request.md. ROLE-3 REQ-2 REQ-4 FUND-3 FUND-6 FUND-7 TENANT-2 RETRY-3 RETRY-4
// SYS-1. The reservation and the status change happen together, in one BEGIN IMMEDIATE transaction.

const inputSchema = z.strictObject({
  request_id: z.string().trim().min(1).max(64),
});

const outputSchema = z.strictObject({
  request: requestObjectSchema,
  fund: fundSummarySchema,
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

function handler({ db, caller }: ToolContext, input: Input): Output {
  const approve = db.transaction((): Output => {
    // 1. Request in the caller's nonprofit? Another nonprofit's request is "not found" (TENANT-2).
    const request = db
      .prepare<[string, string], { fund_id: string; amount_cents: number; status: RequestRow['status'] }>(
        'SELECT fund_id, amount_cents, status FROM requests WHERE id = ? AND nonprofit_id = ?',
      )
      .get(input.request_id, caller.nonprofitId);
    if (request === undefined) {
      throw new ToolError('NOT_FOUND', 'Request not found');
    }

    // 2. Only PENDING can be approved (REQ-2, RETRY-3).
    if (request.status !== 'PENDING') {
      throw new ToolError('INVALID_STATE', `Request is ${request.status}, expected PENDING`, {
        current_status: request.status,
      });
    }

    // 3. Reserve the full amount, only if enough is available: check and update are one statement.
    //    better-sqlite3 binds a JS number as REAL; CAST keeps the sum and the check in integers (INPUT-2).
    const reserved = db
      .prepare(
        `UPDATE funds SET committed_cents = committed_cents + CAST(? AS INTEGER)
          WHERE id = ? AND nonprofit_id = ? AND allocation_cents - committed_cents - paid_cents >= CAST(? AS INTEGER)`,
      )
      .run(request.amount_cents, request.fund_id, caller.nonprofitId, request.amount_cents);
    if (reserved.changes === 0) {
      const fund = readFund(db, request.fund_id, caller.nonprofitId);
      const requested = formatCents(request.amount_cents);
      const available = formatCents(fund.allocation_cents - fund.committed_cents - fund.paid_cents);
      throw new ToolError('INSUFFICIENT_FUNDS', `Fund has ${available} available, request needs ${requested}`, {
        requested,
        available,
      });
    }

    // 4. The status changes only from PENDING.
    const decided = db
      .prepare(
        `UPDATE requests SET status = 'APPROVED', decided_by = ?, decided_at = ?
          WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'`,
      )
      .run(caller.staffId, nowIso(), input.request_id, caller.nonprofitId);
    if (decided.changes !== 1) {
      // Cannot happen inside the write turn; if it does, the throw rolls the reservation back too.
      throw new Error('approve_request: the request left PENDING during the transaction');
    }

    const approved = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.id = ? AND r.nonprofit_id = ?`)
      .get(input.request_id, caller.nonprofitId);
    if (approved === undefined) {
      throw new Error('approve_request: the approved request could not be read back');
    }
    return { request: formatRequest(approved), fund: formatFund(readFund(db, request.fund_id, caller.nonprofitId)) };
  });

  // BEGIN IMMEDIATE: the write turn is taken before reading, so competing approvals cannot both
  // see the same balance. Any throw above rolls the whole transaction back.
  return approve.immediate();
}

function readFund(db: Db, fundId: string, nonprofitId: string): FundRow {
  const fund = db
    .prepare<[string, string], FundRow>(
      'SELECT id, name, allocation_cents, committed_cents, paid_cents FROM funds WHERE id = ? AND nonprofit_id = ?',
    )
    .get(fundId, nonprofitId);
  if (fund === undefined) {
    throw new Error("approve_request: the request's fund could not be read");
  }
  return fund;
}

export const approveRequestTool: ToolDefinition = {
  name: 'approve_request',
  description:
    "Approve a PENDING assistance request in your nonprofit. The full requested amount is reserved from the request's fund. Fails if the fund does not have enough available money, or if the request is not PENDING. Returns the approved request and the fund's totals after the approval.",
  allowedRoles: ['program_manager'],
  inputSchema,
  outputSchema,
  handler,
};

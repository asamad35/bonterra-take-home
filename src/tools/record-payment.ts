import * as z from 'zod/v4';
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
import type { ToolContext, ToolDefinition } from './types.js';

// spec/tools/06-record-payment.md. ROLE-4 REQ-2 REQ-4 FUND-5 FUND-7 TENANT-2 RETRY-3 RETRY-4 SYS-1.
// The status change and the move from committed to paid happen together, in one BEGIN IMMEDIATE
// transaction. Payment is always the full approved amount, once.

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
  const recordPayment = db.transaction((): Output => {
    // 1. Request in the caller's nonprofit? Another nonprofit's request is "not found" (TENANT-2).
    const request = db
      .prepare<[string, string], { fund_id: string; amount_cents: number; status: RequestRow['status'] }>(
        'SELECT fund_id, amount_cents, status FROM requests WHERE id = ? AND nonprofit_id = ?',
      )
      .get(input.request_id, caller.nonprofitId);
    if (request === undefined) {
      throw new ToolError('NOT_FOUND', 'Request not found');
    }

    // 2. Only APPROVED can be paid; a repeated call stops here, so money moves once (RETRY-3, RETRY-4).
    if (request.status !== 'APPROVED') {
      throw new ToolError('INVALID_STATE', `Request is ${request.status}, expected APPROVED`, {
        current_status: request.status,
      });
    }

    // 3. The status changes only from APPROVED.
    const paid = db
      .prepare(
        `UPDATE requests SET status = 'PAID', paid_by = ?, paid_at = ?
          WHERE id = ? AND nonprofit_id = ? AND status = 'APPROVED'`,
      )
      .run(caller.staffId, nowIso(), input.request_id, caller.nonprofitId);
    if (paid.changes !== 1) {
      throw new Error('record_payment: the request left APPROVED during the transaction');
    }

    // 4. Move the full amount from committed to paid; available does not change (FUND-5).
    //    better-sqlite3 binds a JS number as REAL; CAST keeps both sums in integers (INPUT-2).
    const moved = db
      .prepare(
        `UPDATE funds SET committed_cents = committed_cents - CAST(? AS INTEGER), paid_cents = paid_cents + CAST(? AS INTEGER)
          WHERE id = ? AND nonprofit_id = ?`,
      )
      .run(request.amount_cents, request.amount_cents, request.fund_id, caller.nonprofitId);
    if (moved.changes !== 1) {
      // The throw rolls the status change back too.
      throw new Error("record_payment: the request's fund could not be updated");
    }

    const paidRequest = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.id = ? AND r.nonprofit_id = ?`)
      .get(input.request_id, caller.nonprofitId);
    const fund = db
      .prepare<[string, string], FundRow>(
        'SELECT id, name, allocation_cents, committed_cents, paid_cents FROM funds WHERE id = ? AND nonprofit_id = ?',
      )
      .get(request.fund_id, caller.nonprofitId);
    if (paidRequest === undefined || fund === undefined) {
      throw new Error('record_payment: the paid request or its fund could not be read back');
    }
    return { request: formatRequest(paidRequest), fund: formatFund(fund) };
  });

  // BEGIN IMMEDIATE: any throw above rolls the whole transaction back.
  return recordPayment.immediate();
}

export const recordPaymentTool: ToolDefinition = {
  name: 'record_payment',
  description:
    "Record a payment for an APPROVED assistance request in your nonprofit. The payment is always for the full approved amount and can be recorded only once per request. This is a simulated payment: no real money is sent. Fails if the request is not APPROVED. Returns the paid request and the fund's totals after the payment.",
  allowedRoles: ['finance'],
  inputSchema,
  outputSchema,
  handler,
};

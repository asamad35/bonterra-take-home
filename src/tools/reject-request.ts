import * as z from 'zod/v4';
import { ToolError } from '../core/errors.js';
import { REQUEST_SELECT, formatRequest, nowIso, requestObjectSchema, type RequestRow } from '../core/format.js';
import type { ToolContext, ToolDefinition } from './types.js';

// spec/tools/05-reject-request.md. ROLE-3 REQ-2 REQ-4 REQ-7 FUND-4 TENANT-2 RETRY-3 SYS-1.
// Changes the request's status only. Fund totals are neither read nor written; only the fund's
// name is read, by the shared select, for the request object.

const inputSchema = z.strictObject({
  request_id: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(1).max(500).optional(),
});

const outputSchema = z.strictObject({
  request: requestObjectSchema,
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

function handler({ db, caller }: ToolContext, input: Input): Output {
  const reject = db.transaction((): Output => {
    // 1. Request in the caller's nonprofit? Another nonprofit's request is "not found" (TENANT-2).
    const request = db
      .prepare<[string, string], { status: RequestRow['status'] }>(
        'SELECT status FROM requests WHERE id = ? AND nonprofit_id = ?',
      )
      .get(input.request_id, caller.nonprofitId);
    if (request === undefined) {
      throw new ToolError('NOT_FOUND', 'Request not found');
    }

    // 2. Only PENDING can be rejected (REQ-2, RETRY-3).
    if (request.status !== 'PENDING') {
      throw new ToolError('INVALID_STATE', `Request is ${request.status}, expected PENDING`, {
        current_status: request.status,
      });
    }

    // 3. The status changes only from PENDING. The reason is optional (REQ-7).
    const decided = db
      .prepare(
        `UPDATE requests SET status = 'REJECTED', decided_by = ?, decided_at = ?, rejection_reason = ?
          WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'`,
      )
      .run(caller.staffId, nowIso(), input.reason ?? null, input.request_id, caller.nonprofitId);
    if (decided.changes !== 1) {
      throw new Error('reject_request: the request left PENDING during the transaction');
    }

    const rejected = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.id = ? AND r.nonprofit_id = ?`)
      .get(input.request_id, caller.nonprofitId);
    if (rejected === undefined) {
      throw new Error('reject_request: the rejected request could not be read back');
    }
    return { request: formatRequest(rejected) };
  });

  // BEGIN IMMEDIATE: any throw above rolls the whole transaction back.
  return reject.immediate();
}

export const rejectRequestTool: ToolDefinition = {
  name: 'reject_request',
  description:
    'Reject a PENDING assistance request in your nonprofit. You may include a short `reason`. No money is affected. Fails if the request is not PENDING. Returns the rejected request.',
  allowedRoles: ['program_manager'],
  inputSchema,
  outputSchema,
  handler,
};

import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import { ToolError } from '../core/errors.js';
import { REQUEST_SELECT, formatRequest, nowIso, requestObjectSchema, type RequestRow } from '../core/format.js';
import { amountSchema, formatCents, toCents } from '../core/money.js';
import type { ToolContext, ToolDefinition } from './types.js';

// spec/tools/03-create-request.md. ROLE-2 REQ-1 REQ-4 REQ-6 FUND-2 TENANT-2 TENANT-3 RETRY-1 RETRY-2
// INPUT-1 INPUT-5. Inserts one PENDING request; fund totals never change here.

const inputSchema = z.strictObject({
  participant_id: z.string().trim().min(1).max(64),
  fund_id: z.string().trim().min(1).max(64),
  amount: amountSchema,
  purpose: z.string().trim().min(1).max(200),
  idempotency_key: z.string().trim().min(8).max(64),
});

const outputSchema = z.strictObject({
  request: requestObjectSchema,
  created: z.boolean(),
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

function handler({ db, caller }: ToolContext, input: Input): Output {
  const create = db.transaction((): Output => {
    const amountCents = toCents(input.amount); // "300.00" -> 30000

    // 1. Key already used in this nonprofit? Same data: the existing request, as it is now.
    const existing = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.nonprofit_id = ? AND r.idempotency_key = ?`)
      .get(caller.nonprofitId, input.idempotency_key);
    if (existing !== undefined) {
      const sameData =
        existing.participant_id === input.participant_id &&
        existing.fund_id === input.fund_id &&
        existing.amount_cents === amountCents &&
        existing.purpose === input.purpose;
      if (!sameData) {
        throw new ToolError('IDEMPOTENCY_CONFLICT', 'This idempotency_key was already used with different data');
      }
      return { request: formatRequest(existing), created: false };
    }

    // 2. Participant in the caller's nonprofit?
    const participant = db
      .prepare<[string, string], { id: string }>('SELECT id FROM participants WHERE id = ? AND nonprofit_id = ?')
      .get(input.participant_id, caller.nonprofitId);
    if (participant === undefined) {
      throw new ToolError('NOT_FOUND', 'Participant not found', { field: 'participant_id' });
    }

    // 3. Fund in the caller's nonprofit?
    const fund = db
      .prepare<[string, string], { id: string; allocation_cents: number }>(
        'SELECT id, allocation_cents FROM funds WHERE id = ? AND nonprofit_id = ?',
      )
      .get(input.fund_id, caller.nonprofitId);
    if (fund === undefined) {
      throw new ToolError('NOT_FOUND', 'Fund not found', { field: 'fund_id' });
    }

    // 4. Against the fixed allocation, not the available balance (REQ-6).
    if (amountCents > fund.allocation_cents) {
      const allocation = formatCents(fund.allocation_cents);
      throw new ToolError(
        'AMOUNT_EXCEEDS_ALLOCATION',
        `Amount ${formatCents(amountCents)} is larger than the fund's allocation of ${allocation}`,
        { allocation },
      );
    }

    // 5. Insert, PENDING, created by the caller. better-sqlite3 binds a JS number as REAL; CAST
    //    stores the amount as an integer without relying on the column's affinity (INPUT-2).
    const id = randomUUID();
    db.prepare(
      `INSERT INTO requests (id, nonprofit_id, participant_id, fund_id, purpose, amount_cents, idempotency_key, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, CAST(? AS INTEGER), ?, 'PENDING', ?, ?)`,
    ).run(
      id,
      caller.nonprofitId,
      input.participant_id,
      input.fund_id,
      input.purpose,
      amountCents,
      input.idempotency_key,
      caller.staffId,
      nowIso(),
    );

    const created = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.id = ? AND r.nonprofit_id = ?`)
      .get(id, caller.nonprofitId);
    if (created === undefined) {
      throw new Error('create_request: the inserted request could not be read back');
    }
    return { request: formatRequest(created), created: true };
  });

  // BEGIN IMMEDIATE: any throw above rolls the whole transaction back.
  return create.immediate();
}

export const createRequestTool: ToolDefinition = {
  name: 'create_request',
  description:
    'Create an assistance request for a participant in your nonprofit. Get `participant_id` from `list_participants` and `fund_id` from `list_funds`. `amount` is in US dollars as a string, for example "300.00". Generate one unique `idempotency_key` per new request and send the same key again if you retry. The request starts as PENDING; no money is reserved until a program manager approves it.',
  allowedRoles: ['case_worker'],
  inputSchema,
  outputSchema,
  handler,
};

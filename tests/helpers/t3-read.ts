import type { Db } from '../../src/db/connection.js';
import { toErrorBody, validateInput, type ErrorBody } from '../../src/core/errors.js';
import { resolveCaller } from '../../src/core/identity.js';
import type { ToolDefinition } from '../../src/tools/types.js';

// Helpers of the read-tool tests (T3). They call the tool logic directly, as the shared middleware
// would after its three steps: identity, role (not needed for these tests), input validation.

/**
 * Resolves `staffId` to a caller, validates `raw` with the tool's own input schema, and runs the
 * handler. Throws what the pipeline would turn into an error result: use `callToolError` to read it.
 */
export function callTool<I, O>(db: Db, tool: ToolDefinition<I, O>, staffId: string, raw: unknown = {}): O {
  const caller = resolveCaller(db, staffId);
  const input = validateInput(tool.inputSchema, raw) as I;
  return tool.handler({ db, caller }, input);
}

/** The error body of a call that must fail. The test fails if the call succeeds. */
export function callToolError<I, O>(db: Db, tool: ToolDefinition<I, O>, staffId: string, raw: unknown = {}): ErrorBody {
  try {
    callTool(db, tool, staffId, raw);
  } catch (err) {
    return toErrorBody(err);
  }
  throw new Error(`${tool.name} succeeded, but the test expected it to fail`);
}

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';

/** One `requests` row. Everything but `id` has a default; `nonprofitId` picks the defaults of the rest. */
export interface RequestSeed {
  id: string;
  /** `nonprofit_a` (default) or `nonprofit_b`. Picks the default participant, fund and staff. */
  nonprofitId?: 'nonprofit_a' | 'nonprofit_b';
  participantId?: string;
  fundId?: string;
  purpose?: string;
  amountCents?: number;
  status?: RequestStatus;
  createdBy?: string;
  createdAt?: string;
  decidedBy?: string;
  decidedAt?: string;
  paidBy?: string;
  paidAt?: string;
  rejectionReason?: string;
}

const DEFAULT_CREATED_AT = '2026-12-08T10:00:00.000Z';
const DEFAULT_DECIDED_AT = '2026-12-08T10:05:00.000Z';
const DEFAULT_PAID_AT = '2026-12-08T10:10:00.000Z';

/**
 * Inserts a request with plain SQL (create_request is another task's tool). The database checks the
 * row like any other, so the status, who and when fields must agree. Fund totals are not touched.
 */
export function insertRequest(db: Db, seed: RequestSeed): void {
  const nonprofitId = seed.nonprofitId ?? 'nonprofit_a';
  const side = nonprofitId === 'nonprofit_b' ? 'b' : 'a';
  const status = seed.status ?? 'PENDING';
  const decided = status !== 'PENDING';
  const paid = status === 'PAID';

  db.prepare(
    `INSERT INTO requests
       (id, nonprofit_id, participant_id, fund_id, purpose, amount_cents, idempotency_key, status,
        created_by, created_at, decided_by, decided_at, paid_by, paid_at, rejection_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    seed.id,
    nonprofitId,
    seed.participantId ?? `${side}_participant_1`,
    seed.fundId ?? `${side}_fund_1`,
    seed.purpose ?? 'Rent for March',
    seed.amountCents ?? 30000,
    `key-${seed.id}`,
    status,
    seed.createdBy ?? `${side}_caseworker_1`,
    seed.createdAt ?? DEFAULT_CREATED_AT,
    decided ? (seed.decidedBy ?? `${side}_manager_1`) : null,
    decided ? (seed.decidedAt ?? DEFAULT_DECIDED_AT) : null,
    paid ? (seed.paidBy ?? `${side}_finance_1`) : null,
    paid ? (seed.paidAt ?? DEFAULT_PAID_AT) : null,
    seed.rejectionReason ?? null,
  );
}

/** Inserts many requests in one transaction. */
export function insertRequests(db: Db, seeds: readonly RequestSeed[]): void {
  db.transaction(() => {
    for (const seed of seeds) insertRequest(db, seed);
  }).immediate();
}

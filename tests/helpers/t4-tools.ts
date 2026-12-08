import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { ToolError, toErrorBody, validateInput, type ErrorBody, type ErrorCode } from '../../src/core/errors.js';
import { resolveCaller } from '../../src/core/identity.js';
import type { Db } from '../../src/db/connection.js';
import { approveRequestTool } from '../../src/tools/approve-request.js';
import { createRequestTool } from '../../src/tools/create-request.js';
import { getRequestTool } from '../../src/tools/get-request.js';
import { listRequestsTool } from '../../src/tools/list-requests.js';
import { recordPaymentTool } from '../../src/tools/record-payment.js';
import { rejectRequestTool } from '../../src/tools/reject-request.js';
import type { ToolDefinition } from '../../src/tools/types.js';

// T4 test helpers. They call the tools' logic directly (the four write tools, and get_request and
// list_requests to read back), in the order of the pipeline in spec/tools/00-common.md:
// 1. identity (resolveCaller), 3. validation (the tool's own schema), 4. tool logic.
// Step 2, the role check, belongs to the shared middleware (T5, AC-14).
//
// Database checks read the tables directly, with SQL written here, so they do not depend on the
// code under test.

/** ISO 8601 UTC with milliseconds, for example 2026-12-08T10:00:00.000Z. */
export const ISO_UTC_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export type CallResult =
  | { tool: ToolDefinition; ok: true; output: any }
  | { tool: ToolDefinition; ok: false; error: ErrorBody; thrown: unknown };

/** One tool call: identity, validation, tool logic. Any throw becomes the one error shape. */
export function callTool(db: Db, staffId: string, tool: ToolDefinition, raw: unknown): CallResult {
  try {
    const caller = resolveCaller(db, staffId);
    const input = validateInput(tool.inputSchema, raw);
    return { tool, ok: true, output: tool.handler({ db, caller }, input) };
  } catch (thrown) {
    return { tool, ok: false, error: toErrorBody(thrown), thrown };
  }
}

/** The call succeeded, and its output matches the tool's output schema exactly (INPUT-4). Returns the output. */
export function ok(result: CallResult): any {
  if (!result.ok) {
    throw new Error(`expected ${result.tool.name} to succeed, got ${JSON.stringify(result.error)}${describeThrown(result.thrown)}`);
  }
  expect(result.tool.outputSchema.parse(result.output)).toEqual(result.output);
  return result.output;
}

/** The call failed with this status and code (never asserts on the message). Returns the error body. */
export function fails(result: CallResult, status: number, code: ErrorCode): ErrorBody {
  if (result.ok) {
    throw new Error(`expected ${result.tool.name} to fail with ${status} ${code}, it succeeded: ${JSON.stringify(result.output)}`);
  }
  expect({ status: result.error.status, code: result.error.code }, describeThrown(result.thrown)).toEqual({ status, code });
  return result.error;
}

// A non-ToolError is hidden behind INTERNAL_ERROR; show the real error in the test output.
function describeThrown(thrown: unknown): string {
  if (thrown instanceof ToolError) return '';
  return thrown instanceof Error ? `\n(thrown: ${thrown.stack ?? thrown.message})` : `\n(thrown: ${String(thrown)})`;
}

// ---------------------------------------------------------------------------------------------
// The four write tools, with the seed's staff as default callers.

export interface CreateFields {
  participant_id?: unknown;
  fund_id?: unknown;
  amount?: unknown;
  purpose?: unknown;
  idempotency_key?: unknown;
}

/** create_request with a valid input (a new idempotency key each time), changed by `fields`. */
export function createRequest(db: Db, fields: CreateFields = {}, staffId = 'a_caseworker_1'): CallResult {
  return callTool(db, staffId, createRequestTool, {
    participant_id: 'a_participant_1',
    fund_id: 'a_fund_1',
    amount: '300.00',
    purpose: 'Rent for March',
    idempotency_key: randomUUID(),
    ...fields,
  });
}

/** Creates a request (the test fails if that fails) and returns its id. */
export function newRequestId(db: Db, fields: CreateFields = {}, staffId = 'a_caseworker_1'): string {
  return ok(createRequest(db, fields, staffId)).request.id;
}

export function approve(db: Db, requestId: string, staffId = 'a_manager_1'): CallResult {
  return callTool(db, staffId, approveRequestTool, { request_id: requestId });
}

export function reject(db: Db, requestId: string, reason?: string, staffId = 'a_manager_1'): CallResult {
  const raw = reason === undefined ? { request_id: requestId } : { request_id: requestId, reason };
  return callTool(db, staffId, rejectRequestTool, raw);
}

export function pay(db: Db, requestId: string, staffId = 'a_finance_1'): CallResult {
  return callTool(db, staffId, recordPaymentTool, { request_id: requestId });
}

/** get_request, for reading a request back the way a client does. */
export function getRequest(db: Db, requestId: string, staffId = 'a_manager_1'): CallResult {
  return callTool(db, staffId, getRequestTool, { request_id: requestId });
}

/** list_requests with optional filters (status, fund_id, participant_id, offset). */
export function listRequests(db: Db, filters: Record<string, unknown> = {}, staffId = 'a_manager_1'): CallResult {
  return callTool(db, staffId, listRequestsTool, filters);
}

// ---------------------------------------------------------------------------------------------
// Reading the database directly.

export interface StoredRequest {
  id: string;
  nonprofit_id: string;
  participant_id: string;
  fund_id: string;
  purpose: string;
  amount_cents: number;
  idempotency_key: string;
  status: string;
  created_by: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  rejection_reason: string | null;
}

export interface StoredFund {
  id: string;
  nonprofit_id: string;
  name: string;
  allocation_cents: number;
  committed_cents: number;
  paid_cents: number;
  created_at: string;
}

export function storedRequest(db: Db, id: string): StoredRequest | undefined {
  return db.prepare<[string], StoredRequest>('SELECT * FROM requests WHERE id = ?').get(id);
}

export function storedFund(db: Db, id: string): StoredFund | undefined {
  return db.prepare<[string], StoredFund>('SELECT * FROM funds WHERE id = ?').get(id);
}

export function requestCount(db: Db): number {
  return db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM requests').get()?.n ?? -1;
}

/** Cents as a dollar string with two decimals, written independently of src/core/money.ts. */
function dollars(cents: number): string {
  expect(Number.isInteger(cents), `${cents} is not a whole number of cents`).toBe(true);
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** The fund's totals as spec/acceptance.md writes them: "committed / paid / available". */
export function fundLine(db: Db, fundId: string): string {
  const fund = storedFund(db, fundId);
  if (fund === undefined) throw new Error(`no fund ${fundId}`);
  const available = fund.allocation_cents - fund.committed_cents - fund.paid_cents;
  return `${dollars(fund.committed_cents)} / ${dollars(fund.paid_cents)} / ${dollars(available)}`;
}

/**
 * FUND-7, for every fund: committed equals the sum of the fund's APPROVED requests and paid the
 * sum of its PAID requests (spec/database/04-funds.md, "Invariant").
 */
export function expectFundTotalsMatchRequests(db: Db): void {
  const rows = db
    .prepare<[], { id: string; committed_cents: number; paid_cents: number; approved_sum: number; paid_sum: number }>(
      `SELECT f.id, f.committed_cents, f.paid_cents,
              (SELECT COALESCE(SUM(r.amount_cents), 0) FROM requests r WHERE r.fund_id = f.id AND r.status = 'APPROVED') AS approved_sum,
              (SELECT COALESCE(SUM(r.amount_cents), 0) FROM requests r WHERE r.fund_id = f.id AND r.status = 'PAID') AS paid_sum
         FROM funds f ORDER BY f.id`,
    )
    .all();
  expect(rows.length).toBe(3);
  for (const row of rows) {
    expect({ fund: row.id, committed: row.committed_cents, paid: row.paid_cents }, 'FUND-7').toEqual({
      fund: row.id,
      committed: row.approved_sum,
      paid: row.paid_sum,
    });
  }
}

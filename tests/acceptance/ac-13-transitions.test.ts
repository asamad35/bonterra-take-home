import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/connection.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  expectFundTotalsMatchRequests,
  fails,
  newRequestId,
  ok,
  pay,
  reject,
  storedFund,
  storedRequest,
  type CallResult,
} from '../helpers/t4-tools.js';

// AC-13 · Transitions that are not allowed (REQ-2, RETRY-3, SYS-1), spec/acceptance.md:
//   PENDING  + record_payment   -> 409 INVALID_STATE, current_status: PENDING
//   REJECTED + approve_request  -> 409 INVALID_STATE, current_status: REJECTED
//   REJECTED + record_payment   -> 409 INVALID_STATE, current_status: REJECTED
//   APPROVED + reject_request   -> 409 INVALID_STATE, current_status: APPROVED
//   PAID     + approve_request  -> 409 INVALID_STATE, current_status: PAID
//   PAID     + reject_request   -> 409 INVALID_STATE, current_status: PAID
// After each row the request and its fund are unchanged.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
type WriteTool = 'approve_request' | 'reject_request' | 'record_payment';

/** A $300.00 request on a_fund_1, brought to `status` through the tools. */
function requestIn(db: Db, status: Status): string {
  const id = newRequestId(db, { amount: '300.00' });
  if (status === 'APPROVED' || status === 'PAID') ok(approve(db, id));
  if (status === 'REJECTED') ok(reject(db, id, 'Not eligible'));
  if (status === 'PAID') ok(pay(db, id));
  expect(storedRequest(db, id)?.status).toBe(status);
  return id;
}

function call(db: Db, tool: WriteTool, id: string): CallResult {
  if (tool === 'approve_request') return approve(db, id);
  if (tool === 'reject_request') return reject(db, id, 'Changed my mind');
  return pay(db, id);
}

const ROWS: Array<[Status, WriteTool]> = [
  ['PENDING', 'record_payment'],
  ['REJECTED', 'approve_request'],
  ['REJECTED', 'record_payment'],
  ['APPROVED', 'reject_request'],
  ['PAID', 'approve_request'],
  ['PAID', 'reject_request'],
];

describe('AC-13: transitions that are not allowed', () => {
  it.each(ROWS)('AC-13: a %s request, %s: 409 INVALID_STATE with that current_status; the request and its fund are unchanged', (status, tool) => {
    const id = requestIn(t.db, status);
    const requestBefore = storedRequest(t.db, id);
    const fundBefore = storedFund(t.db, 'a_fund_1');

    const error = fails(call(t.db, tool, id), 409, 'INVALID_STATE');

    expect(error.details).toEqual({ current_status: status });
    expect(storedRequest(t.db, id)).toEqual(requestBefore);
    expect(storedFund(t.db, 'a_fund_1')).toEqual(fundBefore);
    expectFundTotalsMatchRequests(t.db);
  });
});

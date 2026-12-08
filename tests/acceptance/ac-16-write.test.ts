import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/connection.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  newRequestId,
  ok,
  pay,
  reject,
  storedFund,
  storedRequest,
  type CallResult,
} from '../helpers/t4-tools.js';

// AC-16 · Another nonprofit's records (TENANT-1, TENANT-2), spec/acceptance.md, the write rows
// (T3 tests the read rows in ac-16-read.test.ts):
//   Given  nonprofit B has request RB, PENDING, $300.00 on b_fund_1
//   a_manager_1  approve_request (RB)  -> 404 NOT_FOUND
//   a_manager_1  reject_request (RB)   -> 404 NOT_FOUND
//   a_finance_1  record_payment (RB)   -> 404 NOT_FOUND
//   Then   RB is still PENDING and b_fund_1 is still 0.00 / 0.00 / 8000.00. The 404 is identical
//          to the one for an id that does not exist.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** RB: nonprofit B's PENDING $300.00 request on b_fund_1, created by B's case worker. */
function createRB(db: Db): string {
  return newRequestId(
    db,
    { participant_id: 'b_participant_1', fund_id: 'b_fund_1', amount: '300.00', purpose: 'Electricity bill' },
    'b_caseworker_1',
  );
}

const ROWS: Array<[string, string, (db: Db, id: string, staffId: string) => CallResult]> = [
  ['a_manager_1', 'approve_request', (db, id, staffId) => approve(db, id, staffId)],
  ['a_manager_1', 'reject_request', (db, id, staffId) => reject(db, id, 'Not ours', staffId)],
  ['a_finance_1', 'record_payment', (db, id, staffId) => pay(db, id, staffId)],
];

describe("AC-16: another nonprofit's records (write tools)", () => {
  it.each(ROWS)('AC-16: %s, %s on RB: 404 NOT_FOUND, identical to the 404 for an id that does not exist', (staffId, _tool, call) => {
    const rb = createRB(t.db);
    const rbBefore = storedRequest(t.db, rb);
    const fundBefore = storedFund(t.db, 'b_fund_1');
    expect(rbBefore?.status).toBe('PENDING');

    const forRB = fails(call(t.db, rb, staffId), 404, 'NOT_FOUND');
    const forUnknown = fails(call(t.db, UNKNOWN_ID, staffId), 404, 'NOT_FOUND');

    expect(forRB).toEqual(forUnknown);
    expect(storedRequest(t.db, rb)).toEqual(rbBefore);
    expect(storedFund(t.db, 'b_fund_1')).toEqual(fundBefore);
    expect(fundLine(t.db, 'b_fund_1')).toBe('0.00 / 0.00 / 8000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-16: after all three calls RB is still PENDING and b_fund_1 is still 0.00 / 0.00 / 8000.00', () => {
    const rb = createRB(t.db);

    for (const [staffId, , call] of ROWS) fails(call(t.db, rb, staffId), 404, 'NOT_FOUND');

    expect(storedRequest(t.db, rb)).toMatchObject({ status: 'PENDING', decided_by: null, paid_by: null, rejection_reason: null });
    expect(fundLine(t.db, 'b_fund_1')).toBe('0.00 / 0.00 / 8000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it("AC-16: once B has approved RB, nonprofit A can neither pay nor reject it, and B's money does not move", () => {
    const rb = createRB(t.db);
    ok(approve(t.db, rb, 'b_manager_1'));
    expect(fundLine(t.db, 'b_fund_1')).toBe('300.00 / 0.00 / 7700.00');
    const rbBefore = storedRequest(t.db, rb);

    fails(pay(t.db, rb, 'a_finance_1'), 404, 'NOT_FOUND');
    fails(reject(t.db, rb, undefined, 'a_manager_1'), 404, 'NOT_FOUND');
    fails(approve(t.db, rb, 'a_manager_1'), 404, 'NOT_FOUND');

    expect(storedRequest(t.db, rb)).toEqual(rbBefore);
    expect(fundLine(t.db, 'b_fund_1')).toBe('300.00 / 0.00 / 7700.00');
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

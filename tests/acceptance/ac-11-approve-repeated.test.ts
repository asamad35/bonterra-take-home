import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  newRequestId,
  ok,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-11 · Approve is repeated (RETRY-3, RETRY-4), spec/acceptance.md:
//   Given  R1 ($300.00 on a_fund_1) was approved: 300.00 / 0.00 / 9700.00
//   When   approve_request is called for R1 again
//   Then   409 INVALID_STATE, current_status: "APPROVED". Fund still 300.00 / 0.00 / 9700.00.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-11: approve is repeated', () => {
  it('AC-11: approving R1 again fails with 409 INVALID_STATE (current_status APPROVED); nothing is reserved twice', () => {
    const r1 = newRequestId(t.db, { amount: '300.00' });
    ok(approve(t.db, r1));
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 0.00 / 9700.00');
    const before = storedRequest(t.db, r1);

    // The same manager retries, and the other manager tries too.
    for (const manager of ['a_manager_1', 'a_manager_2']) {
      const error = fails(approve(t.db, r1, manager), 409, 'INVALID_STATE');
      expect(error.details).toEqual({ current_status: 'APPROVED' });
    }

    expect(storedRequest(t.db, r1)).toEqual(before);
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 0.00 / 9700.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

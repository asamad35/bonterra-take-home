import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  newRequestId,
  ok,
  pay,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-12 · Payment is repeated (RETRY-3, RETRY-4, FUND-5), spec/acceptance.md:
//   Given  R1 was paid: 0.00 / 300.00 / 9700.00
//   When   record_payment is called for R1 again
//   Then   409 INVALID_STATE, current_status: "PAID". Fund still 0.00 / 300.00 / 9700.00.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-12: payment is repeated', () => {
  it('AC-12: paying R1 again fails with 409 INVALID_STATE (current_status PAID); money moves once', () => {
    const r1 = newRequestId(t.db, { amount: '300.00' });
    ok(approve(t.db, r1));
    const paid = ok(pay(t.db, r1));
    // FUND-5: the payment moved the amount from committed to paid; available did not change.
    expect(paid.fund).toMatchObject({ committed: '0.00', paid: '300.00', available: '9700.00' });
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 300.00 / 9700.00');
    const before = storedRequest(t.db, r1);

    const error = fails(pay(t.db, r1), 409, 'INVALID_STATE');

    expect(error.details).toEqual({ current_status: 'PAID' });
    expect(storedRequest(t.db, r1)).toEqual(before);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 300.00 / 9700.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

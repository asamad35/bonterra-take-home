import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  ISO_UTC_MS,
  approve,
  expectFundTotalsMatchRequests,
  fundLine,
  newRequestId,
  ok,
  pay,
  reject,
  storedFund,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-07 · Totals always equal the requests (FUND-7), spec/acceptance.md:
//   Given  on a_fund_1: R1 $100, R2 $200, R3 $300, R4 $400, R5 $500
//   When   approve R1, R2, R3 · reject R4 · leave R5 pending · pay R1, R2
//   Then   fund is 300.00 / 300.00 / 9400.00. committed equals the sum of APPROVED requests (R3).
//          paid equals the sum of PAID requests (R1 + R2).
// The FUND-7 check runs after every step here, and at the end of every other T4 scenario.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-07: totals always equal the requests', () => {
  it('AC-07: after the mixed actions a_fund_1 is 300.00 / 300.00 / 9400.00, and its totals equal its requests after every step', () => {
    const r1 = newRequestId(t.db, { amount: '100' });
    const r2 = newRequestId(t.db, { amount: '200' });
    const r3 = newRequestId(t.db, { amount: '300' });
    const r4 = newRequestId(t.db, { amount: '400' });
    const r5 = newRequestId(t.db, { amount: '500' });
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(t.db);

    for (const id of [r1, r2, r3]) {
      ok(approve(t.db, id));
      expectFundTotalsMatchRequests(t.db);
    }
    expect(fundLine(t.db, 'a_fund_1')).toBe('600.00 / 0.00 / 9400.00');

    ok(reject(t.db, r4));
    expectFundTotalsMatchRequests(t.db);
    expect(fundLine(t.db, 'a_fund_1')).toBe('600.00 / 0.00 / 9400.00');

    const paidR1 = ok(pay(t.db, r1));
    expectFundTotalsMatchRequests(t.db);
    expect(paidR1.fund).toMatchObject({ committed: '500.00', paid: '100.00', available: '9400.00' });
    const paidR2 = ok(pay(t.db, r2));
    expectFundTotalsMatchRequests(t.db);

    expect(paidR2.fund).toEqual({
      id: 'a_fund_1',
      name: 'Housing Assistance Grant',
      allocation: '10000.00',
      committed: '300.00',
      paid: '300.00',
      available: '9400.00',
    });
    expect(paidR2.request).toMatchObject({ id: r2, status: 'PAID', paid_by: 'a_finance_1', decided_by: 'a_manager_1' });
    expect(paidR2.request.paid_at).toMatch(ISO_UTC_MS);
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 300.00 / 9400.00');
    expect([r1, r2, r3, r4, r5].map((id) => storedRequest(t.db, id)?.status)).toEqual([
      'PAID',
      'PAID',
      'APPROVED',
      'REJECTED',
      'PENDING',
    ]);
    // committed is R3 alone; paid is R1 + R2.
    expect(storedFund(t.db, 'a_fund_1')).toMatchObject({ committed_cents: 30000, paid_cents: 10000 + 20000 });
    expectFundTotalsMatchRequests(t.db);
  });
});

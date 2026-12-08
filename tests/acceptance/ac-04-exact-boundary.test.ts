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

// AC-04 · Exact boundary (FUND-1, FUND-3), spec/acceptance.md:
//   Given  a_fund_2 untouched (available $500.00). R1 is $500.00, R2 is $0.01, both PENDING
//   When   a_manager_1 approves R1, then R2
//   Then   R1 succeeds: fund is 500.00 / 0.00 / 0.00. R2 fails with 422 INSUFFICIENT_FUNDS.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-04: exact boundary', () => {
  it('AC-04: R1 ($500.00) takes the whole fund, 500.00 / 0.00 / 0.00; R2 ($0.01) then fails with 422 INSUFFICIENT_FUNDS', () => {
    const r1 = newRequestId(t.db, { fund_id: 'a_fund_2', amount: '500.00', purpose: 'Bus passes' });
    const r2 = newRequestId(t.db, { fund_id: 'a_fund_2', amount: '0.01', purpose: 'Bus passes' });
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00');

    const first = ok(approve(t.db, r1));

    expect(first.request).toMatchObject({ id: r1, status: 'APPROVED', decided_by: 'a_manager_1' });
    expect(first.fund).toEqual({
      id: 'a_fund_2',
      name: 'Transportation Fund',
      allocation: '500.00',
      committed: '500.00',
      paid: '0.00',
      available: '0.00',
    });
    expect(fundLine(t.db, 'a_fund_2')).toBe('500.00 / 0.00 / 0.00');

    const error = fails(approve(t.db, r2), 422, 'INSUFFICIENT_FUNDS');

    expect(error.details).toEqual({ requested: '0.01', available: '0.00' });
    expect(storedRequest(t.db, r2)).toMatchObject({ status: 'PENDING', decided_by: null });
    expect(fundLine(t.db, 'a_fund_2')).toBe('500.00 / 0.00 / 0.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

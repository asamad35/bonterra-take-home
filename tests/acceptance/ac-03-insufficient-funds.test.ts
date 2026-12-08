import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  newRequestId,
  ok,
  storedFund,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-03 · Insufficient funds (FUND-3, SYS-1), spec/acceptance.md:
//   Given  a_fund_2: R1 ($400.00) approved, so 400.00 / 0.00 / 100.00. R2 ($400.00) is PENDING
//   When   a_manager_1 approves R2
//   Then   422 INSUFFICIENT_FUNDS with requested: "400.00", available: "100.00". R2 is still
//          PENDING. Fund still 400.00 / 0.00 / 100.00.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-03: insufficient funds', () => {
  it('AC-03: approving R2 with 100.00 available fails with 422 INSUFFICIENT_FUNDS; R2 stays PENDING and the fund is unchanged', () => {
    const r1 = newRequestId(t.db, { fund_id: 'a_fund_2', amount: '400.00', purpose: 'Bus passes' });
    const r2 = newRequestId(t.db, { fund_id: 'a_fund_2', amount: '400.00', purpose: 'Bus passes' });
    ok(approve(t.db, r1));
    expect(fundLine(t.db, 'a_fund_2')).toBe('400.00 / 0.00 / 100.00');
    const r2Before = storedRequest(t.db, r2);
    const fundBefore = storedFund(t.db, 'a_fund_2');

    const error = fails(approve(t.db, r2), 422, 'INSUFFICIENT_FUNDS');

    expect(error.details).toEqual({ requested: '400.00', available: '100.00' });
    expect(storedRequest(t.db, r2)).toEqual(r2Before);
    expect(storedRequest(t.db, r2)).toMatchObject({ status: 'PENDING', decided_by: null, decided_at: null });
    expect(storedFund(t.db, 'a_fund_2')).toEqual(fundBefore);
    expect(fundLine(t.db, 'a_fund_2')).toBe('400.00 / 0.00 / 100.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  createRequest,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  newRequestId,
  ok,
  requestCount,
} from '../helpers/t4-tools.js';

// AC-06 · Amount larger than the fund (REQ-6), spec/acceptance.md:
//   Given  a_fund_2 has an allocation of $500.00
//   When   a_caseworker_1 creates a request for "800.00", then one for "500.00"
//   Then   The first fails with 422 AMOUNT_EXCEEDS_ALLOCATION, allocation: "500.00", and no
//          request exists. The second is created as PENDING.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-06: amount larger than the fund', () => {
  it('AC-06: "800.00" fails with 422 AMOUNT_EXCEEDS_ALLOCATION (allocation "500.00") and creates nothing; "500.00" is created as PENDING', () => {
    const error = fails(createRequest(t.db, { fund_id: 'a_fund_2', amount: '800.00', purpose: 'Bus passes' }), 422, 'AMOUNT_EXCEEDS_ALLOCATION');

    expect(error.details).toEqual({ allocation: '500.00' });
    expect(requestCount(t.db)).toBe(0);

    const second = ok(createRequest(t.db, { fund_id: 'a_fund_2', amount: '500.00', purpose: 'Bus passes' }));

    expect(second.created).toBe(true);
    expect(second.request).toMatchObject({ status: 'PENDING', amount: '500.00', fund_id: 'a_fund_2', created_by: 'a_caseworker_1' });
    expect(requestCount(t.db)).toBe(1);
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00'); // FUND-2: creating changes no total
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-06: one cent over the allocation ("500.01") is refused the same way', () => {
    const error = fails(createRequest(t.db, { fund_id: 'a_fund_2', amount: '500.01' }), 422, 'AMOUNT_EXCEEDS_ALLOCATION');

    expect(error.details).toEqual({ allocation: '500.00' });
    expect(requestCount(t.db)).toBe(0);
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-06 (REQ-6): the check uses the fixed allocation, not the available balance', () => {
    ok(approve(t.db, newRequestId(t.db, { fund_id: 'a_fund_2', amount: '400.00' })));
    expect(fundLine(t.db, 'a_fund_2')).toBe('400.00 / 0.00 / 100.00');

    const { request } = ok(createRequest(t.db, { fund_id: 'a_fund_2', amount: '500.00' }));

    expect(request.status).toBe('PENDING');
    expect(requestCount(t.db)).toBe(2);
    expect(fundLine(t.db, 'a_fund_2')).toBe('400.00 / 0.00 / 100.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

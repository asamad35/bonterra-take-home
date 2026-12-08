import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  createRequest,
  expectFundTotalsMatchRequests,
  fundLine,
  newRequestId,
  ok,
  storedFund,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-08 · Exact cents (INPUT-1, INPUT-2), spec/acceptance.md:
//   Given  a_fund_1 untouched
//   When   requests for "0.10" and "0.20" are created and approved; another is created with "100"
//          and another with "100.1"
//   Then   fund committed is exactly "0.30", available is "9999.70". The other two requests show
//          amount: "100.00" and "100.10".
// (T2's unit tests cover the conversion table itself; this runs it through the tools.)

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-08: exact cents', () => {
  it('AC-08: "0.10" + "0.20" approved give committed exactly "0.30" and available "9999.70"; "100" and "100.1" show as "100.00" and "100.10"', () => {
    const dime = newRequestId(t.db, { amount: '0.10' });
    const twentyCents = newRequestId(t.db, { amount: '0.20' });
    ok(approve(t.db, dime));
    const { fund } = ok(approve(t.db, twentyCents));

    expect(fund).toEqual({
      id: 'a_fund_1',
      name: 'Housing Assistance Grant',
      allocation: '10000.00',
      committed: '0.30',
      paid: '0.00',
      available: '9999.70',
    });
    expect(storedFund(t.db, 'a_fund_1')).toMatchObject({ committed_cents: 30, paid_cents: 0 });

    const hundred = ok(createRequest(t.db, { amount: '100' }));
    const hundredTen = ok(createRequest(t.db, { amount: '100.1' }));

    expect(hundred.request.amount).toBe('100.00');
    expect(hundredTen.request.amount).toBe('100.10');
    expect(storedRequest(t.db, hundred.request.id)?.amount_cents).toBe(10000);
    expect(storedRequest(t.db, hundredTen.request.id)?.amount_cents).toBe(10010);
    expect(storedRequest(t.db, dime)?.amount_cents).toBe(10);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.30 / 0.00 / 9999.70');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-08 (INPUT-2): every stored amount and total is an SQLite INTEGER, never a REAL', () => {
    ok(approve(t.db, newRequestId(t.db, { amount: '0.10' })));
    ok(approve(t.db, newRequestId(t.db, { amount: '0.20' })));
    newRequestId(t.db, { amount: '100.1' });

    const types = t.db
      .prepare(
        `SELECT DISTINCT typeof(amount_cents) AS type FROM requests
         UNION SELECT DISTINCT typeof(committed_cents) FROM funds
         UNION SELECT DISTINCT typeof(paid_cents) FROM funds`,
      )
      .all();
    expect(types).toEqual([{ type: 'integer' }]);
    expectFundTotalsMatchRequests(t.db);
  });
});

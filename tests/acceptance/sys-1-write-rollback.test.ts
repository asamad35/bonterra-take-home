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
  storedFund,
  storedRequest,
} from '../helpers/t4-tools.js';

// SYS-1 · Any invalid action leaves business state unchanged; FUND-7 · fund totals always equal
// the requests. spec/tools/04-approve-request.md and 06-record-payment.md: the fund update and the
// status update "happen together or not at all".
//
// A RAISE(ABORT) trigger makes the second of the two writes fail after the first one has run.
// SQLite then undoes only the failing statement; the first write is undone only because both run in
// one transaction. The call answers 500 INTERNAL_ERROR (an unexpected failure, SYS-7).

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('SYS-1: a write that fails halfway changes nothing', () => {
  it('SYS-1: approve_request, when the status update after the reserve fails: 500 INTERNAL_ERROR, the reserve is undone and the request stays PENDING', () => {
    const id = newRequestId(t.db, { amount: '300.00' });
    const requestBefore = storedRequest(t.db, id);
    const fundBefore = storedFund(t.db, 'a_fund_1');
    // approve_request writes the fund first (the reserve), then the request's status.
    t.db.exec(`CREATE TRIGGER fail_status_update BEFORE UPDATE OF status ON requests
               BEGIN SELECT RAISE(ABORT, 'forced failure of the second write'); END`);

    fails(approve(t.db, id), 500, 'INTERNAL_ERROR');

    expect(storedRequest(t.db, id)).toEqual(requestBefore);
    expect(storedRequest(t.db, id)?.status).toBe('PENDING');
    expect(storedFund(t.db, 'a_fund_1')).toEqual(fundBefore);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('SYS-1: record_payment, when the fund update after the status update fails: 500 INTERNAL_ERROR, the request stays APPROVED and the fund is unchanged', () => {
    const id = newRequestId(t.db, { amount: '300.00' });
    ok(approve(t.db, id));
    const requestBefore = storedRequest(t.db, id);
    const fundBefore = storedFund(t.db, 'a_fund_1');
    // record_payment writes the request's status first, then the fund.
    t.db.exec(`CREATE TRIGGER fail_fund_update BEFORE UPDATE ON funds
               BEGIN SELECT RAISE(ABORT, 'forced failure of the second write'); END`);

    fails(pay(t.db, id), 500, 'INTERNAL_ERROR');

    expect(storedRequest(t.db, id)).toEqual(requestBefore);
    expect(storedRequest(t.db, id)?.status).toBe('APPROVED');
    expect(storedFund(t.db, 'a_fund_1')).toEqual(fundBefore);
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 0.00 / 9700.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  ISO_UTC_MS,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  getRequest,
  newRequestId,
  ok,
  reject,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-02 · Create, reject with a reason (FUND-4, REQ-7), spec/acceptance.md:
//   Given  a PENDING request of $400.00 on a_fund_2
//   When   a_manager_1 calls reject_request with reason "Outside this fund's purpose"
//   Then   status REJECTED; rejection_reason holds the text; decided_by: a_manager_1.
//          a_fund_2 is 0.00 / 0.00 / 500.00. get_request returns the same reason.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

const REASON = "Outside this fund's purpose";

/** The PENDING $400.00 request on a_fund_2 of the "Given". */
function pendingOnFund2(): string {
  return newRequestId(t.db, { participant_id: 'a_participant_2', fund_id: 'a_fund_2', amount: '400.00', purpose: 'Bus passes' });
}

describe('AC-02: create, reject with a reason', () => {
  it('AC-02: the request becomes REJECTED with the reason and decided_by a_manager_1; a_fund_2 stays 0.00 / 0.00 / 500.00', () => {
    const id = pendingOnFund2();
    expect(storedRequest(t.db, id)?.status).toBe('PENDING');

    const { request } = ok(reject(t.db, id, REASON));

    expect(request).toMatchObject({
      id,
      status: 'REJECTED',
      rejection_reason: REASON,
      decided_by: 'a_manager_1',
      amount: '400.00',
      fund_id: 'a_fund_2',
      created_by: 'a_caseworker_1',
      paid_by: null,
      paid_at: null,
    });
    expect(request.decided_at).toMatch(ISO_UTC_MS);
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-02: get_request returns the same reason, whichever role of the nonprofit reads it', () => {
    const id = pendingOnFund2();
    const { request } = ok(reject(t.db, id, REASON));

    for (const staffId of ['a_manager_1', 'a_caseworker_1', 'a_finance_1']) {
      const read = ok(getRequest(t.db, id, staffId));
      expect(read.request.rejection_reason, staffId).toBe(REASON);
      expect(read.request, staffId).toEqual(request);
    }
    // The reason is stored with the request itself (REQ-7).
    expect(storedRequest(t.db, id)).toMatchObject({ status: 'REJECTED', rejection_reason: REASON, decided_by: 'a_manager_1' });
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-02 (REQ-7): without a reason the request is REJECTED with rejection_reason null; the fund is unchanged', () => {
    const id = pendingOnFund2();

    const { request } = ok(reject(t.db, id));

    expect(request).toMatchObject({ id, status: 'REJECTED', rejection_reason: null, decided_by: 'a_manager_1' });
    expect(storedRequest(t.db, id)?.rejection_reason).toBeNull();
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-02 (REQ-7): a reason of 1 to 500 characters is accepted; empty, blank or 501 characters is 400 VALIDATION_ERROR and the request stays PENDING', () => {
    const id = pendingOnFund2();
    for (const reason of ['', '   ', 'r'.repeat(501)]) {
      fails(reject(t.db, id, reason), 400, 'VALIDATION_ERROR');
    }
    expect(storedRequest(t.db, id)).toMatchObject({ status: 'PENDING', decided_by: null, rejection_reason: null });

    const { request } = ok(reject(t.db, id, 'r'.repeat(500)));
    expect(request.rejection_reason).toBe('r'.repeat(500));
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

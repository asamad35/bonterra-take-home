import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequestTool } from '../../src/tools/create-request.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  callTool,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  listRequests,
  ok,
  requestCount,
  storedRequest,
} from '../helpers/t4-tools.js';

// AC-10 · Key reused with different data (RETRY-2), spec/acceptance.md:
//   Given  a $300.00 request created with K1
//   When   the call is repeated with K1 but amount: "500.00"
//   Then   409 IDEMPOTENCY_CONFLICT. Still exactly one request, amount "300.00".
// "Exactly one request" is checked with list_requests, and by counting the table (all nonprofits).

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

const K1 = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const INPUT = {
  participant_id: 'a_participant_1',
  fund_id: 'a_fund_1',
  amount: '300.00',
  purpose: 'Rent for March',
  idempotency_key: K1,
};
const create = (raw: unknown) => callTool(t.db, 'a_caseworker_1', createRequestTool, raw);

describe('AC-10: key reused with different data', () => {
  it('AC-10: K1 with amount "500.00" fails with 409 IDEMPOTENCY_CONFLICT; still exactly one request, amount "300.00"', () => {
    const first = ok(create(INPUT));

    fails(create({ ...INPUT, amount: '500.00' }), 409, 'IDEMPOTENCY_CONFLICT');

    const listed = ok(listRequests(t.db, {}, 'a_caseworker_1'));
    expect(listed).toEqual({ requests: [first.request], has_more: false });
    expect(listed.requests[0].amount).toBe('300.00');
    expect(requestCount(t.db)).toBe(1);
    expect(storedRequest(t.db, first.request.id)).toMatchObject({ amount_cents: 30000, status: 'PENDING' });
    // The original data still retries cleanly, and the amount is still "300.00".
    expect(ok(create(INPUT))).toEqual({ request: { ...first.request, amount: '300.00' }, created: false });
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-10: a different participant, fund or purpose with K1 is a conflict too, and creates nothing', () => {
    const first = ok(create(INPUT));

    for (const changed of [
      { participant_id: 'a_participant_2' },
      { fund_id: 'a_fund_2' },
      { purpose: 'Rent for April' },
    ]) {
      fails(create({ ...INPUT, ...changed }), 409, 'IDEMPOTENCY_CONFLICT');
    }

    expect(ok(listRequests(t.db, {}, 'a_caseworker_1'))).toEqual({ requests: [first.request], has_more: false });
    expect(requestCount(t.db)).toBe(1);
    expect(storedRequest(t.db, first.request.id)).toMatchObject({
      participant_id: 'a_participant_1',
      fund_id: 'a_fund_1',
      purpose: 'Rent for March',
      amount_cents: 30000,
    });
    expectFundTotalsMatchRequests(t.db);
  });
});

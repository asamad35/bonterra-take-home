import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequestTool } from '../../src/tools/create-request.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  approve,
  callTool,
  expectFundTotalsMatchRequests,
  fundLine,
  listRequests,
  ok,
  requestCount,
} from '../helpers/t4-tools.js';

// AC-09 · Create is retried (RETRY-1, RETRY-4, REQ-5), spec/acceptance.md:
//   Given  a request created with idempotency key K1
//   When   the identical call is sent again with K1
//   Then   the same request id is returned with created: false. list_requests shows exactly one
//          request.
// The table is counted too: list_requests shows the caller's nonprofit only, the count covers all.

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
const create = (raw: unknown, staffId = 'a_caseworker_1') => callTool(t.db, staffId, createRequestTool, raw);

describe('AC-09: create is retried', () => {
  it('AC-09: the identical call with K1 returns the same request with created: false; exactly one request exists', () => {
    const first = ok(create(INPUT));
    expect(first.created).toBe(true);

    const second = ok(create(INPUT));

    expect(second.created).toBe(false);
    expect(second.request.id).toBe(first.request.id);
    expect(second.request).toEqual(first.request);
    expect(ok(listRequests(t.db, {}, 'a_caseworker_1'))).toEqual({ requests: [first.request], has_more: false });
    expect(requestCount(t.db)).toBe(1);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it('AC-09: "300" and "300.00" are the same amount, so the retry returns the same request', () => {
    const first = ok(create({ ...INPUT, amount: '300' }));

    const second = ok(create({ ...INPUT, amount: '300.00' }));

    expect(second).toEqual({ request: first.request, created: false });
    expect(requestCount(t.db)).toBe(1);
  });

  it('AC-09 (RETRY-4): a retry after approval returns the request as it is now (APPROVED, created: false) and reserves nothing again', () => {
    const first = ok(create(INPUT));
    ok(approve(t.db, first.request.id));
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 0.00 / 9700.00');

    const retry = ok(create(INPUT));

    expect(retry.created).toBe(false);
    expect(retry.request).toMatchObject({ id: first.request.id, status: 'APPROVED', decided_by: 'a_manager_1' });
    expect(requestCount(t.db)).toBe(1);
    expect(fundLine(t.db, 'a_fund_1')).toBe('300.00 / 0.00 / 9700.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it("AC-09: the key belongs to the caller's nonprofit: nonprofit B can use K1 for its own request, and A's retry still returns A's request", () => {
    const a = ok(create(INPUT));

    const b = ok(
      create(
        { participant_id: 'b_participant_1', fund_id: 'b_fund_1', amount: '300.00', purpose: 'Rent for March', idempotency_key: K1 },
        'b_caseworker_1',
      ),
    );

    expect(b.created).toBe(true);
    expect(b.request.id).not.toBe(a.request.id);
    expect(b.request.created_by).toBe('b_caseworker_1');
    const aRetry = ok(create(INPUT));
    expect(aRetry).toEqual({ request: a.request, created: false });
    expect(ok(listRequests(t.db, {}, 'a_caseworker_1'))).toEqual({ requests: [a.request], has_more: false });
    expect(ok(listRequests(t.db, {}, 'b_caseworker_1'))).toEqual({ requests: [b.request], has_more: false });
    expect(requestCount(t.db)).toBe(2);
    expectFundTotalsMatchRequests(t.db);
  });
});

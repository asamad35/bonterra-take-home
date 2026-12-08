import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getFundingSummaryTool } from '../../src/tools/get-funding-summary.js';
import { getRequestTool } from '../../src/tools/get-request.js';
import { listFundsTool } from '../../src/tools/list-funds.js';
import { listParticipantsTool } from '../../src/tools/list-participants.js';
import { listRequestsTool } from '../../src/tools/list-requests.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { callTool, callToolError, insertRequest } from '../helpers/t3-read.js';

// AC-16 · Another nonprofit's records (TENANT-1, TENANT-2), spec/acceptance.md. The read rows:
//
//   Given  nonprofit B has request RB, PENDING, $300.00 on b_fund_1.
//   a_manager_1  get_request (RB)                                        404 NOT_FOUND
//   a_manager_1  get_funding_summary (b_fund_1)                          404 NOT_FOUND
//   a_manager_1  list_requests, list_funds, list_participants            nothing from nonprofit B
//   Then  RB is still PENDING and b_fund_1 is still 0.00 / 0.00 / 8000.00.
//         The 404 is identical to the one for an id that does not exist.
//
// The write rows (approve, reject, record_payment) are in ac-16-write.test.ts (T4).
// Nonprofit A also has a request (RA), so that A's lists are not empty.

const RB = 'b7e1c3a5-2d4f-4b6a-9c8e-1f3a5c7e9b2d';
const RA = '3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47';
const UNKNOWN_REQUEST = '00000000-0000-4000-8000-000000000000';
const UNKNOWN_FUND = 'no_such_fund';

describe('AC-16 · Another nonprofit\'s records (read tools)', () => {
  let t: TestDatabase;

  beforeEach(() => {
    t = createTestDatabase();
    insertRequest(t.db, {
      id: RB,
      nonprofitId: 'nonprofit_b',
      participantId: 'b_participant_1',
      fundId: 'b_fund_1',
      amountCents: 30000,
      status: 'PENDING',
    });
    insertRequest(t.db, { id: RA, nonprofitId: 'nonprofit_a', status: 'PENDING' });
  });

  afterEach(() => t.cleanup());

  it('get_request of the other nonprofit\'s request gives 404 NOT_FOUND, identical to the answer for an unknown id', () => {
    const other = callToolError(t.db, getRequestTool, 'a_manager_1', { request_id: RB });
    const unknown = callToolError(t.db, getRequestTool, 'a_manager_1', { request_id: UNKNOWN_REQUEST });

    expect(other.status).toBe(404);
    expect(other.code).toBe('NOT_FOUND');
    expect(other).toEqual(unknown);
  });

  it('get_funding_summary of the other nonprofit\'s fund gives 404 NOT_FOUND, identical to the answer for an unknown id', () => {
    const other = callToolError(t.db, getFundingSummaryTool, 'a_manager_1', { fund_id: 'b_fund_1' });
    const unknown = callToolError(t.db, getFundingSummaryTool, 'a_manager_1', { fund_id: UNKNOWN_FUND });

    expect(other.status).toBe(404);
    expect(other.code).toBe('NOT_FOUND');
    expect(other).toEqual(unknown);
  });

  it('list_requests returns nothing from nonprofit B, with or without a filter that names B\'s records', () => {
    const all = callTool(t.db, listRequestsTool, 'a_manager_1', {});
    expect(all.requests.map((r) => r.id)).toEqual([RA]);
    expect(all.has_more).toBe(false);

    // PENDING matches RB too, but only in nonprofit B.
    const pending = callTool(t.db, listRequestsTool, 'a_manager_1', { status: 'PENDING' });
    expect(pending.requests.map((r) => r.id)).toEqual([RA]);

    // A fund or participant of the other nonprofit is not an error: it matches nothing.
    for (const filter of [{ fund_id: 'b_fund_1' }, { participant_id: 'b_participant_1' }]) {
      expect(callTool(t.db, listRequestsTool, 'a_manager_1', filter)).toEqual({ requests: [], has_more: false });
    }
  });

  it('list_funds returns only the funds of the caller\'s nonprofit', () => {
    const all = callTool(t.db, listFundsTool, 'a_manager_1', {});
    expect(all.funds.map((f) => f.id)).toEqual(['a_fund_1', 'a_fund_2']);

    // Utilities Relief Fund is in nonprofit B (spec/tools/02-list-funds.md, example 3).
    expect(callTool(t.db, listFundsTool, 'a_manager_1', { name: 'utilities' })).toEqual({ funds: [], has_more: false });
  });

  it('list_participants returns only the participants of the caller\'s nonprofit', () => {
    const all = callTool(t.db, listParticipantsTool, 'a_manager_1', {});
    expect(all.participants.map((p) => p.id)).toEqual(['a_participant_2', 'a_participant_1']);

    // Tom Nguyen and Fatima Noor are in nonprofit B (spec/tools/01-list-participants.md, example 3).
    for (const name of ['tom', 'noor']) {
      expect(callTool(t.db, listParticipantsTool, 'a_manager_1', { name })).toEqual({
        participants: [],
        has_more: false,
      });
    }
  });

  it('reads change nothing: RB is still PENDING and b_fund_1 is still 0.00 / 0.00 / 8000.00', () => {
    callToolError(t.db, getRequestTool, 'a_manager_1', { request_id: RB });
    callToolError(t.db, getFundingSummaryTool, 'a_manager_1', { fund_id: 'b_fund_1' });
    callTool(t.db, listRequestsTool, 'a_manager_1', {});

    expect(t.db.prepare('SELECT status FROM requests WHERE id = ?').get(RB)).toEqual({ status: 'PENDING' });
    expect(t.db.prepare('SELECT committed_cents, paid_cents FROM funds WHERE id = ?').get('b_fund_1')).toEqual({
      committed_cents: 0,
      paid_cents: 0,
    });

    // Nonprofit B's own staff do see both, so the 404s above come from the boundary, not from the setup.
    const own = callTool(t.db, getRequestTool, 'b_manager_1', { request_id: RB });
    expect(own.request.id).toBe(RB);
    expect(own.request.status).toBe('PENDING');
    expect(own.request.amount).toBe('300.00');
    expect(callTool(t.db, getFundingSummaryTool, 'b_manager_1', { fund_id: 'b_fund_1' }).fund).toMatchObject({
      committed: '0.00',
      paid: '0.00',
      available: '8000.00',
    });
  });

  it('the boundary works both ways: nonprofit B cannot read nonprofit A\'s request or fund', () => {
    const request = callToolError(t.db, getRequestTool, 'b_manager_1', { request_id: RA });
    expect(request.status).toBe(404);
    expect(request.code).toBe('NOT_FOUND');

    const fund = callToolError(t.db, getFundingSummaryTool, 'b_finance_1', { fund_id: 'a_fund_1' });
    expect(fund.status).toBe(404);
    expect(fund.code).toBe('NOT_FOUND');

    expect(callTool(t.db, listRequestsTool, 'b_manager_1', {}).requests.map((r) => r.id)).toEqual([RB]);
    expect(callTool(t.db, listFundsTool, 'b_manager_1', {}).funds.map((f) => f.id)).toEqual(['b_fund_1']);
    expect(callTool(t.db, listParticipantsTool, 'b_manager_1', {}).participants.map((p) => p.id)).toEqual([
      'b_participant_2',
      'b_participant_1',
    ]);
  });
});

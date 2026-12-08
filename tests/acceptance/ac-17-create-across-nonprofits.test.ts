import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  createRequest,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  requestCount,
} from '../helpers/t4-tools.js';

// AC-17 · Creating across nonprofits (TENANT-3), spec/acceptance.md:
//   When   a_caseworker_1 creates a request with b_fund_1, then one with b_participant_1
//   Then   both fail with 404 NOT_FOUND (field: fund_id, then field: participant_id). No request
//          exists in either nonprofit.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

describe('AC-17: creating across nonprofits', () => {
  it('AC-17: with b_fund_1, then with b_participant_1: 404 NOT_FOUND (field fund_id, then participant_id); no request exists', () => {
    const withFundOfB = fails(createRequest(t.db, { participant_id: 'a_participant_1', fund_id: 'b_fund_1' }), 404, 'NOT_FOUND');
    expect(withFundOfB.details).toEqual({ field: 'fund_id' });

    const withParticipantOfB = fails(createRequest(t.db, { participant_id: 'b_participant_1', fund_id: 'a_fund_1' }), 404, 'NOT_FOUND');
    expect(withParticipantOfB.details).toEqual({ field: 'participant_id' });

    expect(requestCount(t.db)).toBe(0);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expect(fundLine(t.db, 'b_fund_1')).toBe('0.00 / 0.00 / 8000.00');
    expectFundTotalsMatchRequests(t.db);
  });

  it("AC-17 (TENANT-2): the 404 for nonprofit B's fund or participant is identical to the one for an id that does not exist", () => {
    const fundOfB = fails(createRequest(t.db, { fund_id: 'b_fund_1' }), 404, 'NOT_FOUND');
    const noSuchFund = fails(createRequest(t.db, { fund_id: 'no_such_fund' }), 404, 'NOT_FOUND');
    expect(fundOfB).toEqual(noSuchFund);

    const participantOfB = fails(createRequest(t.db, { participant_id: 'b_participant_1' }), 404, 'NOT_FOUND');
    const noSuchParticipant = fails(createRequest(t.db, { participant_id: 'no_such_participant' }), 404, 'NOT_FOUND');
    expect(participantOfB).toEqual(noSuchParticipant);

    expect(requestCount(t.db)).toBe(0);
    expectFundTotalsMatchRequests(t.db);
  });
});

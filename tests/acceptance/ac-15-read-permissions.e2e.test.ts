import { afterEach, describe, expect, it } from 'vitest';
import {
  CASE_WORKER,
  FINANCE,
  MANAGER_1,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectFundTotalsMatchRequests,
  freshDatabase,
  startServer,
  stopServersAndCleanUp,
} from '../helpers/t6-mcp.js';

// AC-15 · Every role can read (ROLE-1), through MCP:
//   When  Each of the three roles calls list_participants, list_funds, get_request, list_requests,
//         get_funding_summary.
//   Then  All 15 calls succeed.
// Each output is checked against the tool's Output table, and each role sees the same nonprofit A data.

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

describe('AC-15: every role can read, through MCP', { timeout: 120_000 }, () => {
  it('AC-15: case worker, program manager and finance each call the five read tools; all 15 calls succeed', async () => {
    const { db, path } = freshDatabase();
    const sessions = await Promise.all(
      [CASE_WORKER, MANAGER_1, FINANCE].map((staffId) => startServer({ dbPath: path, staffId })),
    );
    // A request to read, created by the case worker.
    const { request } = await sessions[0]!.ok('create_request', createInput());

    let succeeded = 0;
    for (const session of sessions) {
      const participants = await session.ok('list_participants', {});
      expect(participants.participants.map((p) => p.id).sort(), `${session.staffId}`).toEqual([
        'a_participant_1',
        'a_participant_2',
      ]);
      succeeded += 1;

      const funds = await session.ok('list_funds', {});
      expect(funds.funds.map((f) => f.id).sort(), `${session.staffId}`).toEqual(['a_fund_1', 'a_fund_2']);
      succeeded += 1;

      expect((await session.ok('get_request', { request_id: request.id })).request, `${session.staffId}`).toEqual(request);
      succeeded += 1;

      expect(await session.ok('list_requests', {}), `${session.staffId}`).toEqual({ requests: [request], has_more: false });
      succeeded += 1;

      expect(await session.ok('get_funding_summary', { fund_id: 'a_fund_1' }), `${session.staffId}`).toEqual({
        fund: {
          id: 'a_fund_1',
          name: 'Housing Assistance Grant',
          allocation: '10000.00',
          committed: '0.00',
          paid: '0.00',
          available: '10000.00',
        },
      });
      succeeded += 1;
    }
    expect(succeeded).toBe(15);
    expectFundTotalsMatchRequests(db);
  });
});

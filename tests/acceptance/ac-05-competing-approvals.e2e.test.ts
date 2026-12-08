import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { CallToolResult } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import {
  CASE_WORKER,
  MANAGER_1,
  MANAGER_2,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectError,
  expectFundTotalsMatchRequests,
  expectOk,
  freshDatabase,
  fundSummaryOf,
  startServer,
  stopServersAndCleanUp,
  totals,
} from '../helpers/t6-mcp.js';

// AC-05 · Competing approvals (FUND-6), spec/acceptance.md:
//   Given  a_fund_2 untouched ($500.00). R1 and R2, $400.00 each, both PENDING.
//   When   a_manager_1 approves R1 and a_manager_2 approves R2 at the same moment, from two
//          separate server processes.
//   Then   Exactly one succeeds. The other gets 422 INSUFFICIENT_FUNDS, never a lock error or
//          INTERNAL_ERROR. One request APPROVED, one PENDING. Fund is 400.00 / 0.00 / 100.00.
//   "The test repeats this 20 times from a fresh reset; the result must hold every time."
//
// Each round: a fresh database (the real reset), three server processes (the case worker creates
// R1 and R2; each manager has a process of its own). Both managers are connected and have read the
// fund before the two approvals are sent together.
//
// The two approve transactions are made to overlap in every round, not by luck of timing: the test
// holds the database's write lock on a connection of its own (BEGIN IMMEDIATE) while it sends both
// approvals, and releases it LOCK_HOLD_MS later. Both servers have to queue on that lock, so a
// transaction that reads the balance before it takes the write lock (a deferred transaction) or a
// reservation without the balance check shows up here every time.

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

const ROUNDS = 20;
/** How long the test holds the write lock: well under the servers' busy_timeout of 5000 ms. */
const LOCK_HOLD_MS = 300;

/** The call, with its answer (or failure) added to `answered` as soon as it arrives. */
function recordAnswer(
  manager: string,
  call: Promise<CallToolResult>,
  answered: Array<{ manager: string; answer: unknown }>,
): Promise<CallToolResult> {
  return call.then(
    (result) => {
      answered.push({ manager, answer: result.structuredContent });
      return result;
    },
    (error: unknown) => {
      answered.push({ manager, answer: String(error) });
      throw error;
    },
  );
}

describe('AC-05: competing approvals from two server processes', { timeout: 120_000 }, () => {
  for (let round = 1; round <= ROUNDS; round += 1) {
    it(`AC-05 round ${round} of ${ROUNDS}: exactly one approval succeeds, the other is 422 INSUFFICIENT_FUNDS; fund 400.00 / 0.00 / 100.00`, async () => {
      const { db, path } = freshDatabase();
      const [caseWorker, manager1, manager2] = await Promise.all([
        startServer({ dbPath: path, staffId: CASE_WORKER }),
        startServer({ dbPath: path, staffId: MANAGER_1 }),
        startServer({ dbPath: path, staffId: MANAGER_2 }),
      ]);
      expect(manager1.pid).not.toBe(manager2.pid); // two separate server processes

      // Given: R1 and R2, $400.00 each on a_fund_2, both PENDING; the fund untouched.
      const r1 = (
        await caseWorker.ok('create_request', createInput({ participant_id: 'a_participant_1', fund_id: 'a_fund_2', amount: '400.00', purpose: 'Bus passes' }))
      ).request;
      const r2 = (
        await caseWorker.ok('create_request', createInput({ participant_id: 'a_participant_2', fund_id: 'a_fund_2', amount: '400.00', purpose: 'Train tickets' }))
      ).request;
      expect([r1.status, r2.status]).toEqual(['PENDING', 'PENDING']);
      const [seenBy1, seenBy2] = await Promise.all([fundSummaryOf(manager1, 'a_fund_2'), fundSummaryOf(manager2, 'a_fund_2')]);
      expect([totals(seenBy1), totals(seenBy2)]).toEqual(['0.00 / 0.00 / 500.00', '0.00 / 0.00 / 500.00']);

      // Warm-up: each manager's server handles one approve_request first, for an id that does not
      // exist (404 NOT_FOUND, nothing changes). This evens out each server's first-call work before
      // the race.
      await Promise.all([
        manager1.fail('approve_request', { request_id: randomUUID() }, { status: 404, code: 'NOT_FOUND' }),
        manager2.fail('approve_request', { request_id: randomUUID() }, { status: 404, code: 'NOT_FOUND' }),
      ]);

      // When: both approvals are sent at the same moment, one from each process, while the test
      // holds the write lock (BEGIN IMMEDIATE on its own connection, busy_timeout set by
      // openDatabase). Each server must wait for the lock, so neither may answer while it is held.
      // After the rollback, one approval takes the lock and commits; the other takes it next and
      // sees the balance the first one left.
      const lockHolder = openDatabase(path);
      let results: [CallToolResult, CallToolResult];
      try {
        lockHolder.exec('BEGIN IMMEDIATE');
        const answered: Array<{ manager: string; answer: unknown }> = [];
        const sent = [
          recordAnswer(MANAGER_1, manager1.call('approve_request', { request_id: r1.id }), answered),
          recordAnswer(MANAGER_2, manager2.call('approve_request', { request_id: r2.id }), answered),
        ] as const;
        // If the check below fails first, a later rejection is not reported as unhandled
        // (Promise.all still sees it).
        for (const call of sent) call.catch(() => {});
        await sleep(LOCK_HOLD_MS);
        expect(answered, 'no approval is answered while the test holds the write lock').toEqual([]);
        lockHolder.exec('ROLLBACK');
        results = await Promise.all(sent);
      } finally {
        if (lockHolder.inTransaction) lockHolder.exec('ROLLBACK');
        lockHolder.close();
      }
      const [result1, result2] = results;

      // Then: exactly one succeeds.
      const outcomes = [
        { manager: MANAGER_1, request: r1, result: result1 },
        { manager: MANAGER_2, request: r2, result: result2 },
      ];
      const described = JSON.stringify(outcomes.map((o) => ({ manager: o.manager, result: o.result.structuredContent })));
      const winners = outcomes.filter((outcome) => outcome.result.isError !== true);
      const losers = outcomes.filter((outcome) => outcome.result.isError === true);
      expect(winners.length, `exactly one success: ${described}`).toBe(1);
      expect(losers.length, `exactly one failure: ${described}`).toBe(1);
      const winner = winners[0]!;
      const loser = losers[0]!;

      const approved = expectOk('approve_request', winner.result, `approve_request by ${winner.manager}`);
      expect(approved.request).toEqual({
        ...winner.request,
        status: 'APPROVED',
        decided_by: winner.manager,
        decided_at: expect.any(String),
      });
      expect(totals(approved.fund)).toBe('400.00 / 0.00 / 100.00');

      // The other: 422 INSUFFICIENT_FUNDS (so never INTERNAL_ERROR, never a lock error), and it saw
      // the reservation of the winner.
      const refused = expectError(loser.result, { status: 422, code: 'INSUFFICIENT_FUNDS' }, `approve_request by ${loser.manager}`);
      expect(refused.details).toEqual({ requested: '400.00', available: '100.00' });

      // One request APPROVED, one PENDING (and unchanged). Fund 400.00 / 0.00 / 100.00.
      expect((await manager1.ok('get_request', { request_id: winner.request.id })).request).toEqual(approved.request);
      expect((await manager2.ok('get_request', { request_id: loser.request.id })).request).toEqual(loser.request);
      expect(totals(await fundSummaryOf(manager1, 'a_fund_2'))).toBe('400.00 / 0.00 / 100.00');

      // And in the database itself.
      expect(db.prepare('SELECT status, COUNT(*) AS n FROM requests GROUP BY status ORDER BY status').all()).toEqual([
        { status: 'APPROVED', n: 1 },
        { status: 'PENDING', n: 1 },
      ]);
      expect(db.prepare("SELECT committed_cents, paid_cents FROM funds WHERE id = 'a_fund_2'").get()).toEqual({
        committed_cents: 40000,
        paid_cents: 0,
      });
      expectFundTotalsMatchRequests(db);
    });
  }
});

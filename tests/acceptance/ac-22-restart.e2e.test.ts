import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import {
  CASE_WORKER,
  MANAGER_1,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectFundTotalsMatchRequests,
  freshDatabase,
  fundSummaryOf,
  isProcessRunning,
  startServer,
  stopServersAndCleanUp,
  totals,
} from '../helpers/t6-mcp.js';

// AC-22 · Data survives a restart (SYS-2), spec/acceptance.md:
//   Given  A request was created and approved.
//   When   The server process is stopped and a new one is started.
//   Then   get_request still shows APPROVED and the fund summary is unchanged.
//
// Every server process on the file is stopped (and has exited) before the new one starts, and the
// test's own connection is closed too, so the new process can only find the data in the file.

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

describe('AC-22: data survives a restart', { timeout: 120_000 }, () => {
  it('AC-22: after the server processes are stopped and a new one is started on the same file, the request is still APPROVED and the fund summary is unchanged', async () => {
    const database = freshDatabase();
    const { path } = database;
    const [caseWorker, manager] = await Promise.all([
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
    ]);

    // Given: a request was created and approved.
    const { request } = await caseWorker.ok('create_request', createInput({ fund_id: 'a_fund_1', amount: '250.00' }));
    await manager.ok('approve_request', { request_id: request.id });
    const before = {
      request: (await manager.ok('get_request', { request_id: request.id })).request,
      fund: await fundSummaryOf(manager, 'a_fund_1'),
    };
    expect(before.request.status).toBe('APPROVED');
    expect(totals(before.fund)).toBe('250.00 / 0.00 / 9750.00');

    // When: the server processes are stopped...
    database.db.close();
    const oldPids = [caseWorker.pid, manager.pid];
    await Promise.all([caseWorker.close(), manager.close()]);
    for (const pid of oldPids) expect(isProcessRunning(pid), `process ${pid} has exited`).toBe(false);

    // ...and a new one is started on the same file.
    const restarted = await startServer({ dbPath: path, staffId: MANAGER_1 });
    expect(oldPids).not.toContain(restarted.pid);

    // Then: get_request still shows APPROVED and the fund summary is unchanged.
    const after = {
      request: (await restarted.ok('get_request', { request_id: request.id })).request,
      fund: await fundSummaryOf(restarted, 'a_fund_1'),
    };
    expect(after.request.status).toBe('APPROVED');
    expect(after).toEqual(before);

    const db = openDatabase(path);
    try {
      expectFundTotalsMatchRequests(db);
    } finally {
      db.close();
    }
  });
});

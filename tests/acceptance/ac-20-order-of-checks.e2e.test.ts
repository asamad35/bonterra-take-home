import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CASE_WORKER,
  MANAGER_1,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectFundTotalsMatchRequests,
  freshDatabase,
  snapshot,
  startServer,
  stopServersAndCleanUp,
} from '../helpers/t6-mcp.js';

// AC-20 · Order of checks (SYS-8 ROLE-5), row 4, against the real approve_request:
//
// | Caller      | Call                                 | Two things are wrong | Expected      |
// | a_manager_1 | approve_request with an unknown id   | record only          | 404 NOT_FOUND |
//
// (Rows 1 to 3 are pipeline checks, tested by T5.)

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

describe('AC-20: order of checks (row 4)', { timeout: 120_000 }, () => {
  it('AC-20 row 4: a_manager_1 approve_request with an unknown id is 404 NOT_FOUND and changes nothing', async () => {
    const { db, path } = freshDatabase();
    const [caseWorker, manager] = await Promise.all([
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
    ]);
    // A pending request exists, so "unknown" is not just "the table is empty".
    const { request } = await caseWorker.ok('create_request', createInput());

    const before = snapshot(db);
    await manager.fail('approve_request', { request_id: randomUUID() }, { status: 404, code: 'NOT_FOUND' });
    expect(snapshot(db)).toEqual(before);
    expect((await manager.ok('get_request', { request_id: request.id })).request.status).toBe('PENDING');
    expectFundTotalsMatchRequests(db);
  });
});

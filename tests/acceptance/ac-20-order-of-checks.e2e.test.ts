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

// AC-20 · Order of checks (SYS-8 ROLE-5), against the real server and the real approve_request:
//
// | Caller         | Call                                 | Two things are wrong | Expected              |
// | no identity    | approve_request {}                   | identity and input   | 401 UNAUTHENTICATED   |
// | a_caseworker_1 | approve_request {}                   | role and input       | 403 FORBIDDEN         |
// | a_manager_1    | approve_request {}                   | input only           | 400 VALIDATION_ERROR  |
// | a_manager_1    | approve_request with an unknown id   | record only          | 404 NOT_FOUND         |
//
// (T5 also runs rows 1 to 3 on its stub server.)

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

describe('AC-20: order of checks', { timeout: 120_000 }, () => {
  it('AC-20 rows 1 to 3: approve_request {} is 401 UNAUTHENTICATED with no identity, 403 FORBIDDEN for a_caseworker_1, 400 VALIDATION_ERROR for a_manager_1; nothing changes', async () => {
    const { db, path } = freshDatabase();
    const [noIdentity, caseWorker, manager] = await Promise.all([
      startServer({ dbPath: path }), // STAFF_ID not set
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
    ]);
    // A pending request exists, so "nothing changes" is checked against real data.
    await caseWorker.ok('create_request', createInput());

    const before = snapshot(db);
    await noIdentity.fail('approve_request', {}, { status: 401, code: 'UNAUTHENTICATED' }); // row 1
    await caseWorker.fail('approve_request', {}, { status: 403, code: 'FORBIDDEN' }); // row 2
    await manager.fail('approve_request', {}, { status: 400, code: 'VALIDATION_ERROR' }); // row 3
    expect(snapshot(db)).toEqual(before);
    expectFundTotalsMatchRequests(db);
  });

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

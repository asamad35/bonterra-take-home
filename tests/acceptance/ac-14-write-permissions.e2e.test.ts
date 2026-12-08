import { afterEach, describe, expect, it } from 'vitest';
import {
  CASE_WORKER,
  FINANCE,
  MANAGER_1,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectFundTotalsMatchRequests,
  freshDatabase,
  fundSummaryOf,
  snapshot,
  startServer,
  stopServersAndCleanUp,
  totals,
} from '../helpers/t6-mcp.js';

// AC-14 · Each role, each write tool (ROLE-2 ROLE-3 ROLE-4 ROLE-5 SYS-1), through MCP:
//
// | Tool            | case worker | program manager | finance |
// | create_request  |      ✔      |       403       |   403   |
// | approve_request |     403     |        ✔        |   403   |
// | reject_request  |     403     |        ✔        |   403   |
// | record_payment  |     403     |       403       |    ✔    |
//
// "Each 403 is FORBIDDEN and changes nothing." Each denied call is otherwise valid and aimed at a
// record in a state where the call would succeed, so a missing role check would show as a change.

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

async function startThreeRoles(dbPath: string) {
  const [caseWorker, manager, finance] = await Promise.all([
    startServer({ dbPath, staffId: CASE_WORKER }),
    startServer({ dbPath, staffId: MANAGER_1 }),
    startServer({ dbPath, staffId: FINANCE }),
  ]);
  return { caseWorker, manager, finance };
}

const FORBIDDEN = { status: 403, code: 'FORBIDDEN' } as const;

describe('AC-14: each role, each write tool, through MCP', { timeout: 120_000 }, () => {
  it('AC-14 create_request: program manager 403, finance 403, nothing changes; case worker succeeds', async () => {
    const { db, path } = freshDatabase();
    const { caseWorker, manager, finance } = await startThreeRoles(path);

    for (const denied of [manager, finance]) {
      const before = snapshot(db);
      await denied.fail('create_request', createInput({ amount: '120.00' }), FORBIDDEN);
      expect(snapshot(db), `create_request by ${denied.staffId} changed nothing`).toEqual(before);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 0 });

    const created = await caseWorker.ok('create_request', createInput({ amount: '120.00' }));
    expect(created.created).toBe(true);
    expect(created.request).toMatchObject({ status: 'PENDING', created_by: CASE_WORKER, amount: '120.00' });
    expectFundTotalsMatchRequests(db);
  });

  it('AC-14 approve_request: case worker 403, finance 403, nothing changes; program manager succeeds', async () => {
    const { db, path } = freshDatabase();
    const { caseWorker, manager, finance } = await startThreeRoles(path);
    const { request } = await caseWorker.ok('create_request', createInput({ amount: '120.00' }));

    for (const denied of [caseWorker, finance]) {
      const before = snapshot(db);
      await denied.fail('approve_request', { request_id: request.id }, FORBIDDEN);
      expect(snapshot(db), `approve_request by ${denied.staffId} changed nothing`).toEqual(before);
    }
    expect(totals(await fundSummaryOf(manager, 'a_fund_1'))).toBe('0.00 / 0.00 / 10000.00');

    const approved = await manager.ok('approve_request', { request_id: request.id });
    expect(approved.request).toMatchObject({ id: request.id, status: 'APPROVED', decided_by: MANAGER_1 });
    expect(totals(approved.fund)).toBe('120.00 / 0.00 / 9880.00');
    expectFundTotalsMatchRequests(db);
  });

  it('AC-14 reject_request: case worker 403, finance 403, nothing changes; program manager succeeds', async () => {
    const { db, path } = freshDatabase();
    const { caseWorker, manager, finance } = await startThreeRoles(path);
    const { request } = await caseWorker.ok('create_request', createInput({ amount: '120.00' }));

    for (const denied of [caseWorker, finance]) {
      const before = snapshot(db);
      await denied.fail('reject_request', { request_id: request.id, reason: 'Outside this fund\'s purpose' }, FORBIDDEN);
      expect(snapshot(db), `reject_request by ${denied.staffId} changed nothing`).toEqual(before);
    }

    const rejected = await manager.ok('reject_request', { request_id: request.id, reason: 'Outside this fund\'s purpose' });
    expect(rejected.request).toMatchObject({
      id: request.id,
      status: 'REJECTED',
      decided_by: MANAGER_1,
      rejection_reason: 'Outside this fund\'s purpose',
    });
    expect(totals(await fundSummaryOf(manager, 'a_fund_1'))).toBe('0.00 / 0.00 / 10000.00');
    expectFundTotalsMatchRequests(db);
  });

  it('AC-14 record_payment: case worker 403, program manager 403, nothing changes; finance succeeds', async () => {
    const { db, path } = freshDatabase();
    const { caseWorker, manager, finance } = await startThreeRoles(path);
    const { request } = await caseWorker.ok('create_request', createInput({ amount: '120.00' }));
    await manager.ok('approve_request', { request_id: request.id });

    for (const denied of [caseWorker, manager]) {
      const before = snapshot(db);
      await denied.fail('record_payment', { request_id: request.id }, FORBIDDEN);
      expect(snapshot(db), `record_payment by ${denied.staffId} changed nothing`).toEqual(before);
    }
    expect(totals(await fundSummaryOf(finance, 'a_fund_1'))).toBe('120.00 / 0.00 / 9880.00');

    const paid = await finance.ok('record_payment', { request_id: request.id });
    expect(paid.request).toMatchObject({ id: request.id, status: 'PAID', paid_by: FINANCE });
    expect(totals(paid.fund)).toBe('0.00 / 120.00 / 9880.00');
    expectFundTotalsMatchRequests(db);
  });
});

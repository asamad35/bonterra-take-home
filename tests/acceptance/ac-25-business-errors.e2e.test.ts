import { randomUUID } from 'node:crypto';
import type { CallToolResult } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CASE_WORKER,
  MANAGER_1,
  TEARDOWN_TIMEOUT_MS,
  createInput,
  expectError,
  expectFundTotalsMatchRequests,
  freshDatabase,
  fundSummaryOf,
  snapshot,
  startServer,
  stopServersAndCleanUp,
  totals,
  type ErrorBody,
  type ErrorCode,
} from '../helpers/t6-mcp.js';

// AC-25 · One error shape (SYS-7), for the business errors of the real tools, through MCP:
//   404, 409 INVALID_STATE, 409 IDEMPOTENCY_CONFLICT, 422 INSUFFICIENT_FUNDS, 422 AMOUNT_EXCEEDS_ALLOCATION.
//   "Each result is marked as an error and carries structured status, code and message, with status
//   matching code."
// The text content carries the same body (spec/sdk-notes.md, "Error result"). Each error also
// changes nothing (SYS-1). (400, 401, 403 and the forced 500 are tested by T5.)

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

/** Marked as an error; structured status, code and message; status matches code; same body in the text content. */
function expectOneErrorShape(
  result: CallToolResult,
  expected: { status: number; code: ErrorCode },
  label: string,
): ErrorBody {
  const body = expectError(result, expected, label);
  expect(typeof body.message, label).toBe('string');
  const texts: string[] = [];
  for (const block of result.content ?? []) if (block.type === 'text') texts.push(block.text);
  expect(texts.length, `${label}: one text content block`).toBe(1);
  expect(JSON.parse(texts[0]!), `${label}: the text content is the same body`).toEqual(result.structuredContent);
  return body;
}

describe('AC-25: one error shape for the business errors of the real tools', { timeout: 120_000 }, () => {
  it('AC-25 404 NOT_FOUND: get_request with an unknown id, get_funding_summary of another nonprofit\'s fund', async () => {
    const { db, path } = freshDatabase();
    const manager = await startServer({ dbPath: path, staffId: MANAGER_1 });

    const before = snapshot(db);
    expectOneErrorShape(
      await manager.call('get_request', { request_id: randomUUID() }),
      { status: 404, code: 'NOT_FOUND' },
      'get_request with an unknown id',
    );
    expectOneErrorShape(
      await manager.call('get_funding_summary', { fund_id: 'b_fund_1' }),
      { status: 404, code: 'NOT_FOUND' },
      'get_funding_summary of b_fund_1 by a_manager_1',
    );
    expect(snapshot(db)).toEqual(before);
    expectFundTotalsMatchRequests(db);
  });

  it('AC-25 409 INVALID_STATE: approving a request that is already APPROVED', async () => {
    const { db, path } = freshDatabase();
    const [caseWorker, manager] = await Promise.all([
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
    ]);
    const { request } = await caseWorker.ok('create_request', createInput({ fund_id: 'a_fund_1', amount: '300.00' }));
    await manager.ok('approve_request', { request_id: request.id });

    const before = snapshot(db);
    const body = expectOneErrorShape(
      await manager.call('approve_request', { request_id: request.id }),
      { status: 409, code: 'INVALID_STATE' },
      'approve_request repeated',
    );
    expect(body.details).toEqual({ current_status: 'APPROVED' });
    expect(snapshot(db)).toEqual(before);
    expect(totals(await fundSummaryOf(manager, 'a_fund_1'))).toBe('300.00 / 0.00 / 9700.00');
    expectFundTotalsMatchRequests(db);
  });

  it('AC-25 409 IDEMPOTENCY_CONFLICT: an idempotency key reused with a different amount', async () => {
    const { db, path } = freshDatabase();
    const caseWorker = await startServer({ dbPath: path, staffId: CASE_WORKER });
    const key = randomUUID();
    const { request } = await caseWorker.ok('create_request', createInput({ amount: '300.00', idempotency_key: key }));

    const before = snapshot(db);
    expectOneErrorShape(
      await caseWorker.call('create_request', createInput({ amount: '500.00', idempotency_key: key })),
      { status: 409, code: 'IDEMPOTENCY_CONFLICT' },
      'create_request with a reused key',
    );
    expect(snapshot(db)).toEqual(before);
    expect(await caseWorker.ok('list_requests', {})).toEqual({ requests: [request], has_more: false });
    expect(request.amount).toBe('300.00');
    expectFundTotalsMatchRequests(db);
  });

  it('AC-25 422 INSUFFICIENT_FUNDS: approving $400.00 when a_fund_2 has $100.00 available', async () => {
    const { db, path } = freshDatabase();
    const [caseWorker, manager] = await Promise.all([
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
    ]);
    const r1 = (await caseWorker.ok('create_request', createInput({ fund_id: 'a_fund_2', amount: '400.00' }))).request;
    const r2 = (await caseWorker.ok('create_request', createInput({ fund_id: 'a_fund_2', amount: '400.00' }))).request;
    await manager.ok('approve_request', { request_id: r1.id });
    expect(totals(await fundSummaryOf(manager, 'a_fund_2'))).toBe('400.00 / 0.00 / 100.00');

    const before = snapshot(db);
    const body = expectOneErrorShape(
      await manager.call('approve_request', { request_id: r2.id }),
      { status: 422, code: 'INSUFFICIENT_FUNDS' },
      'approve_request without enough money',
    );
    expect(body.details).toEqual({ requested: '400.00', available: '100.00' });
    expect(snapshot(db)).toEqual(before);
    expect((await manager.ok('get_request', { request_id: r2.id })).request).toEqual(r2);
    expect(totals(await fundSummaryOf(manager, 'a_fund_2'))).toBe('400.00 / 0.00 / 100.00');
    expectFundTotalsMatchRequests(db);
  });

  it('AC-25 422 AMOUNT_EXCEEDS_ALLOCATION: a request of $800.00 on a_fund_2 (allocation $500.00)', async () => {
    const { db, path } = freshDatabase();
    const caseWorker = await startServer({ dbPath: path, staffId: CASE_WORKER });

    const before = snapshot(db);
    const body = expectOneErrorShape(
      await caseWorker.call('create_request', createInput({ fund_id: 'a_fund_2', amount: '800.00' })),
      { status: 422, code: 'AMOUNT_EXCEEDS_ALLOCATION' },
      'create_request larger than the allocation',
    );
    expect(body.details).toEqual({ allocation: '500.00' });
    expect(snapshot(db)).toEqual(before);
    expect(db.prepare('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 0 });
    expectFundTotalsMatchRequests(db);
  });
});

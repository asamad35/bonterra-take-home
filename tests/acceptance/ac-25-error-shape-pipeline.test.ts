import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { REAL_SERVER, STUB_SERVER, connect, expectError, type McpSession } from '../helpers/t5-mcp.js';
import { STUB } from '../helpers/t5-stub-tools.js';

// AC-25 · One error shape (SYS-7), spec/acceptance.md:
//   When: each of these errors is triggered: 400, 401, 403, 404, 409 INVALID_STATE,
//         409 IDEMPOTENCY_CONFLICT, 422 INSUFFICIENT_FUNDS, 422 AMOUNT_EXCEEDS_ALLOCATION.
//   Then: each result is marked as an error and carries structured status, code and message,
//         with status matching code.
//   A forced internal failure returns 500 INTERNAL_ERROR whose message contains no internal detail.
//
// 400, 401 and 403 come from the pipeline: real server. 404, 409 and 422 come from tool logic,
// which T4 writes: here stub tools throw them, to show that the wrapper returns them in the one
// shape; T6 triggers them with the real tools. The forced failures are a stub that throws a plain
// Error and a stub whose output does not match its own output schema.
// `expectError` checks the shape: isError, status, code and message, status matching code, and the
// text content carrying the same body.

const CREATE_INPUT = {
  participant_id: 'a_participant_1',
  fund_id: 'a_fund_1',
  amount: '300.00',
  purpose: 'Rent for March',
  idempotency_key: '3c9e1f7a-2b4d-4a6c-8e0f-9d8c7b6a5f4e',
};

let t: TestDatabase;
const sessions: McpSession[] = [];

beforeEach(() => {
  t = createTestDatabase();
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  t.cleanup();
});

async function start(entry: string, staffId: string | undefined): Promise<McpSession> {
  const session = await connect(entry, t.path, staffId);
  sessions.push(session);
  return session;
}

describe('AC-25: one error shape', { timeout: 60_000 }, () => {
  it('pipeline errors (real server): 400, 401 and 403', async () => {
    const [anonymous, manager] = await Promise.all([start(REAL_SERVER, undefined), start(REAL_SERVER, 'a_manager_1')]);

    expectError(await manager.call('list_funds', { unexpected: true }), 400, 'VALIDATION_ERROR');
    expectError(await anonymous.call('list_funds', {}), 401, 'UNAUTHENTICATED');
    expectError(await manager.call('create_request', {}), 403, 'FORBIDDEN');
  });

  it('tool errors (stub tools): 404, 409 INVALID_STATE, 409 IDEMPOTENCY_CONFLICT, 422 INSUFFICIENT_FUNDS, 422 AMOUNT_EXCEEDS_ALLOCATION', async () => {
    const [manager, caseWorker] = await Promise.all([start(STUB_SERVER, 'a_manager_1'), start(STUB_SERVER, 'a_caseworker_1')]);

    expectError(await manager.call('approve_request', { request_id: STUB.unknownRequestId }), 404, 'NOT_FOUND');
    const invalidState = await manager.call('approve_request', { request_id: STUB.approvedRequestId });
    expectError(invalidState, 409, 'INVALID_STATE');
    expect(invalidState.structuredContent?.details).toEqual({ current_status: 'APPROVED' });
    expectError(
      await caseWorker.call('create_request', { ...CREATE_INPUT, idempotency_key: STUB.reusedIdempotencyKey }),
      409,
      'IDEMPOTENCY_CONFLICT',
    );
    expectError(await manager.call('approve_request', { request_id: STUB.overBudgetRequestId }), 422, 'INSUFFICIENT_FUNDS');
    expectError(
      await caseWorker.call('create_request', { ...CREATE_INPUT, amount: STUB.tooLargeAmount }),
      422,
      'AMOUNT_EXCEEDS_ALLOCATION',
    );
  });

  it('a forced internal failure: 500 INTERNAL_ERROR with no internal detail; the full error goes to stderr', async () => {
    const manager = await start(STUB_SERVER, 'a_manager_1');

    // The tool throws a plain Error.
    const thrown = await manager.call('approve_request', { request_id: STUB.crashRequestId });
    expectError(thrown, 500, 'INTERNAL_ERROR');
    expect(JSON.stringify(thrown)).not.toContain(STUB.internalDetail);
    expect(JSON.stringify(thrown)).not.toContain('SQLITE');

    // The tool returns output that does not match its output schema.
    const badOutput = await manager.call('approve_request', { request_id: STUB.badOutputRequestId });
    expectError(badOutput, 500, 'INTERNAL_ERROR');
    expect(JSON.stringify(badOutput)).not.toContain('not_in_the_output_schema');

    // Both are logged in full on stderr (read after the process has exited, so nothing is in flight).
    await manager.close();
    expect(manager.stderr()).toContain(STUB.internalDetail);
    expect(manager.stderr()).toContain('not_in_the_output_schema');
  });
});

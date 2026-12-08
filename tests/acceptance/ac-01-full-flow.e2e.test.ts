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
  startServer,
  stopServersAndCleanUp,
  totals,
} from '../helpers/t6-mcp.js';

// AC-01 · Create, approve, pay, summary (spec/acceptance.md), through MCP against the real server:
// one server process per staff member, all three on the same fresh database.
//
// | Step | Caller         | Call                | Expected                                   | a_fund_1 after          |
// | 0    |                |                     |                                            | 0.00 / 0.00 / 10000.00  |
// | 1    | a_caseworker_1 | create_request      | PENDING, created: true, created_by set     | 0.00 / 0.00 / 10000.00  |
// | 2    | a_manager_1    | approve_request     | APPROVED, decided_by: a_manager_1          | 300.00 / 0.00 / 9700.00 |
// | 3    | a_finance_1    | record_payment      | PAID, paid_by: a_finance_1                 | 0.00 / 300.00 / 9700.00 |
// | 4    | a_finance_1    | get_funding_summary | 10000.00, 0.00, 300.00, 9700.00            |                         |
//
// "Every output matches the tool's output schema": each output is checked twice, by the MCP client
// against the output schema the server advertises, and by the helper against the Output table of
// the tool's spec file.

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

const HOUSING = { id: 'a_fund_1', name: 'Housing Assistance Grant', allocation: '10000.00' } as const;

describe('AC-01: create, approve, pay, summary through MCP', { timeout: 120_000 }, () => {
  it('AC-01: the full flow by three staff members gives the statuses and a_fund_1 totals of the AC table', async () => {
    const { db, path } = freshDatabase();
    const [caseWorker, manager, finance] = await Promise.all([
      startServer({ dbPath: path, staffId: CASE_WORKER }),
      startServer({ dbPath: path, staffId: MANAGER_1 }),
      startServer({ dbPath: path, staffId: FINANCE }),
    ]);

    // The tools of this flow advertise an output schema, so the client checks every result against it.
    for (const name of ['create_request', 'approve_request', 'record_payment', 'get_funding_summary']) {
      expect(finance.tools.find((tool) => tool.name === name)?.outputSchema, `${name} has an output schema`).toBeDefined();
    }

    // Step 0
    expect(totals(await fundSummaryOf(finance, 'a_fund_1'))).toBe('0.00 / 0.00 / 10000.00');

    // Step 1: a_caseworker_1 creates the request.
    const created = await caseWorker.ok(
      'create_request',
      createInput({ participant_id: 'a_participant_1', fund_id: 'a_fund_1', amount: '300.00', purpose: 'Rent for March' }),
    );
    expect(created.created).toBe(true);
    expect(created.request).toEqual({
      id: expect.any(String),
      status: 'PENDING',
      participant_id: 'a_participant_1',
      participant_name: 'Ramesh Kumar',
      fund_id: 'a_fund_1',
      fund_name: 'Housing Assistance Grant',
      purpose: 'Rent for March',
      amount: '300.00',
      created_by: CASE_WORKER,
      created_at: expect.any(String),
      decided_by: null,
      decided_at: null,
      paid_by: null,
      paid_at: null,
      rejection_reason: null,
    });
    const requestId = created.request.id;
    expect(totals(await fundSummaryOf(finance, 'a_fund_1'))).toBe('0.00 / 0.00 / 10000.00');

    // Step 2: a_manager_1 approves it.
    const approved = await manager.ok('approve_request', { request_id: requestId });
    expect(approved.request).toEqual({
      ...created.request,
      status: 'APPROVED',
      decided_by: MANAGER_1,
      decided_at: expect.any(String),
    });
    expect(approved.fund).toEqual({ ...HOUSING, committed: '300.00', paid: '0.00', available: '9700.00' });
    expect(totals(await fundSummaryOf(finance, 'a_fund_1'))).toBe('300.00 / 0.00 / 9700.00');

    // Step 3: a_finance_1 records the payment.
    const paid = await finance.ok('record_payment', { request_id: requestId });
    expect(paid.request).toEqual({
      ...approved.request,
      status: 'PAID',
      paid_by: FINANCE,
      paid_at: expect.any(String),
    });
    expect(paid.fund).toEqual({ ...HOUSING, committed: '0.00', paid: '300.00', available: '9700.00' });

    // Step 4: a_finance_1 reads the funding summary.
    const summary = await finance.ok('get_funding_summary', { fund_id: 'a_fund_1' });
    expect(summary).toEqual({
      fund: { ...HOUSING, committed: '0.00', paid: '300.00', available: '9700.00' },
    });

    // The request as stored, read back by another staff member, is the one record_payment returned.
    expect((await manager.ok('get_request', { request_id: requestId })).request).toEqual(paid.request);
    expectFundTotalsMatchRequests(db);
  });
});

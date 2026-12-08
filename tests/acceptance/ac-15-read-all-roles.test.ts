import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTool } from '../../src/tools/index.js';
import { getFundingSummaryTool } from '../../src/tools/get-funding-summary.js';
import { getRequestTool } from '../../src/tools/get-request.js';
import { listFundsTool } from '../../src/tools/list-funds.js';
import { listParticipantsTool } from '../../src/tools/list-participants.js';
import { listRequestsTool } from '../../src/tools/list-requests.js';
import type { ToolDefinition } from '../../src/tools/types.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { callTool, insertRequest } from '../helpers/t3-read.js';

// AC-15 · Every role can read (ROLE-1), spec/acceptance.md, at tool level:
//   When  each of the three roles calls list_participants, list_funds, get_request, list_requests,
//         get_funding_summary
//   Then  all 15 calls succeed.
// The role check itself is the shared middleware's (T5); here every tool is called directly for each
// role, and the tool's declared roles are checked. The same 15 calls run through MCP in T6.
//
// Besides "it succeeds", each answer is compared with the example in the tool's spec file, so a call
// cannot pass by returning something empty or malformed.

const REQUEST_ID = '3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47';

const ROLES = [
  { role: 'case_worker', staffId: 'a_caseworker_1' },
  { role: 'program_manager', staffId: 'a_manager_1' },
  { role: 'finance', staffId: 'a_finance_1' },
] as const;

// The approved request of spec/tools/07-get-request.md, example 1.
const APPROVED_REQUEST = {
  id: REQUEST_ID,
  status: 'APPROVED',
  participant_id: 'a_participant_1',
  participant_name: 'Ramesh Kumar',
  fund_id: 'a_fund_1',
  fund_name: 'Housing Assistance Grant',
  purpose: 'Rent for March',
  amount: '300.00',
  created_by: 'a_caseworker_1',
  created_at: '2026-12-08T10:00:00.000Z',
  decided_by: 'a_manager_1',
  decided_at: '2026-12-08T10:05:00.000Z',
  paid_by: null,
  paid_at: null,
  rejection_reason: null,
};

const READS: ReadonlyArray<{ tool: ToolDefinition; input: unknown; expected: unknown }> = [
  {
    tool: listParticipantsTool, // spec/tools/01-list-participants.md, example 2
    input: {},
    expected: {
      participants: [
        { id: 'a_participant_2', name: 'Alicia Brooks' },
        { id: 'a_participant_1', name: 'Ramesh Kumar' },
      ],
      has_more: false,
    },
  },
  {
    tool: listFundsTool, // spec/tools/02-list-funds.md, example 1
    input: {},
    expected: {
      funds: [
        { id: 'a_fund_1', name: 'Housing Assistance Grant' },
        { id: 'a_fund_2', name: 'Transportation Fund' },
      ],
      has_more: false,
    },
  },
  { tool: getRequestTool, input: { request_id: REQUEST_ID }, expected: { request: APPROVED_REQUEST } },
  { tool: listRequestsTool, input: {}, expected: { requests: [APPROVED_REQUEST], has_more: false } },
  {
    tool: getFundingSummaryTool, // spec/tools/09-get-funding-summary.md, example 1
    input: { fund_id: 'a_fund_1' },
    expected: {
      fund: {
        id: 'a_fund_1',
        name: 'Housing Assistance Grant',
        allocation: '10000.00',
        committed: '300.00',
        paid: '1200.00',
        available: '8500.00',
      },
    },
  },
];

describe('AC-15 · Every role can read', () => {
  let t: TestDatabase;

  beforeEach(() => {
    t = createTestDatabase();
    insertRequest(t.db, {
      id: REQUEST_ID,
      status: 'APPROVED',
      participantId: 'a_participant_1',
      fundId: 'a_fund_1',
      purpose: 'Rent for March',
      amountCents: 30000,
      createdAt: '2026-12-08T10:00:00.000Z',
      decidedAt: '2026-12-08T10:05:00.000Z',
    });
    // The fund row holds the totals (spec/tools/09, example 1): $300.00 committed, $1,200.00 paid.
    t.db.prepare('UPDATE funds SET committed_cents = 30000, paid_cents = 120000 WHERE id = ?').run('a_fund_1');
  });

  afterEach(() => t.cleanup());

  it('covers 5 tools for 3 roles, which is 15 calls', () => {
    expect(ROLES).toHaveLength(3);
    expect(READS).toHaveLength(5);
  });

  for (const { role, staffId } of ROLES) {
    for (const { tool, input, expected } of READS) {
      it(`${role} (${staffId}) calls ${tool.name} and it succeeds`, () => {
        // The tool is registered, and its declared roles include this one.
        expect(findTool(tool.name)).toBe(tool);
        expect(tool.allowedRoles).toContain(role);

        const output = callTool(t.db, tool, staffId, input);

        expect(output).toEqual(expected);
        // INPUT-4: the output matches the tool's output schema (strict, so no extra field either).
        expect(tool.outputSchema.safeParse(output).success).toBe(true);
      });
    }
  }
});

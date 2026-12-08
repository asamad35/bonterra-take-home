import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateInput } from '../../src/core/errors.js';
import { getFundingSummaryTool } from '../../src/tools/get-funding-summary.js';
import { getRequestTool } from '../../src/tools/get-request.js';
import { listFundsTool } from '../../src/tools/list-funds.js';
import { listParticipantsTool } from '../../src/tools/list-participants.js';
import { listRequestsTool } from '../../src/tools/list-requests.js';
import type { ToolDefinition } from '../../src/tools/types.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { callTool, callToolError, insertRequest } from '../helpers/t3-read.js';

// The five read tools against their own spec files (spec/tools/01, 02, 07, 08, 09): the description,
// the input rules, the name filter, the request filters and the money format. The acceptance
// criteria that involve these tools (AC-15, AC-16, AC-26) are in tests/acceptance/.
// Errors are checked by `status` and `code`, never by message text.

const CALLER = 'a_manager_1';

describe('the descriptions are the text of the spec files, word for word', () => {
  const specFile = (name: string) => fileURLToPath(new URL(`../../spec/tools/${name}`, import.meta.url));
  // The block quote under "Description (shown to the AI client)".
  function specDescription(name: string): string {
    const section = readFileSync(specFile(name), 'utf8').split('## Description (shown to the AI client)')[1] ?? '';
    return section
      .split('\n---')[0]!
      .split('\n')
      .filter((line) => line.startsWith('>'))
      .map((line) => line.replace(/^>\s?/, ''))
      .join(' ')
      .trim();
  }

  const CASES: Array<[ToolDefinition, string]> = [
    [listParticipantsTool, '01-list-participants.md'],
    [listFundsTool, '02-list-funds.md'],
    [getRequestTool, '07-get-request.md'],
    [listRequestsTool, '08-list-requests.md'],
    [getFundingSummaryTool, '09-get-funding-summary.md'],
  ];
  for (const [tool, file] of CASES) {
    it(tool.name, () => {
      expect(specDescription(file)).not.toBe('');
      expect(tool.description).toBe(specDescription(file));
    });
  }
});

describe('input rules (00-common.md → Input rules, List tools)', () => {
  let t: TestDatabase;
  beforeEach(() => {
    t = createTestDatabase();
  });
  afterEach(() => t.cleanup());

  const INVALID: Array<[string, ToolDefinition, unknown]> = [
    ['list_participants: unknown field (spec example 4)', listParticipantsTool, { name: 'ram', nonprofit_id: 'nonprofit_b' }],
    ['list_participants: staff_id is not an input', listParticipantsTool, { staff_id: 'a_manager_1' }],
    ['list_participants: role is not an input', listParticipantsTool, { role: 'finance' }],
    ['list_participants: name is blank after trimming', listParticipantsTool, { name: '   ' }],
    ['list_participants: name of 101 characters', listParticipantsTool, { name: 'x'.repeat(101) }],
    ['list_participants: name is not a string', listParticipantsTool, { name: 5 }],
    ['list_participants: offset below 0', listParticipantsTool, { offset: -1 }],
    ['list_participants: offset above 10000', listParticipantsTool, { offset: 10001 }],
    ['list_participants: offset is not an integer', listParticipantsTool, { offset: 1.5 }],
    ['list_participants: offset is a string', listParticipantsTool, { offset: '20' }],
    ['list_funds: empty name (spec example 4)', listFundsTool, { name: '' }],
    ['list_funds: nonprofit_id is not an input', listFundsTool, { nonprofit_id: 'nonprofit_b' }],
    ['list_funds: offset below 0', listFundsTool, { offset: -1 }],
    ['get_request: missing request_id (spec example 3)', getRequestTool, {}],
    ['get_request: empty request_id', getRequestTool, { request_id: '' }],
    ['get_request: request_id of 65 characters', getRequestTool, { request_id: 'x'.repeat(65) }],
    ['get_request: request_id is a number', getRequestTool, { request_id: 123 }],
    ['get_request: unknown field', getRequestTool, { request_id: 'a', nonprofit_id: 'nonprofit_b' }],
    ['list_requests: invalid status (spec example 7)', listRequestsTool, { status: 'DONE' }],
    ['list_requests: status in lower case', listRequestsTool, { status: 'pending' }],
    ['list_requests: empty fund_id', listRequestsTool, { fund_id: '' }],
    ['list_requests: participant_id of 65 characters', listRequestsTool, { participant_id: 'x'.repeat(65) }],
    ['list_requests: offset above 10000', listRequestsTool, { offset: 10001 }],
    ['list_requests: role is not an input', listRequestsTool, { role: 'finance' }],
    ['get_funding_summary: missing fund_id (spec example 4)', getFundingSummaryTool, {}],
    ['get_funding_summary: empty fund_id', getFundingSummaryTool, { fund_id: '' }],
    ['get_funding_summary: unknown field', getFundingSummaryTool, { fund_id: 'a_fund_1', staff_id: 'a_manager_1' }],
  ];

  it.each(INVALID)('%s: 400 VALIDATION_ERROR', (_label, tool, raw) => {
    const error = callToolError(t.db, tool, CALLER, raw);
    expect(error.status).toBe(400);
    expect(error.code).toBe('VALIDATION_ERROR');
  });

  it('strings are trimmed before the length check, and the schema reparses its own output unchanged', () => {
    const padded100 = `  ${'x'.repeat(100)}  `;
    const cases: Array<[ToolDefinition, unknown, unknown]> = [
      [listParticipantsTool, { name: '  ram  ' }, { name: 'ram', offset: 0 }],
      [listParticipantsTool, { name: padded100, offset: 10000 }, { name: 'x'.repeat(100), offset: 10000 }],
      [listFundsTool, {}, { offset: 0 }],
      [getRequestTool, { request_id: ` ${'r'.repeat(64)} ` }, { request_id: 'r'.repeat(64) }],
      [listRequestsTool, { status: 'PAID', fund_id: ' a_fund_1 ' }, { status: 'PAID', fund_id: 'a_fund_1', offset: 0 }],
      [getFundingSummaryTool, { fund_id: ' a_fund_1 ' }, { fund_id: 'a_fund_1' }],
    ];
    for (const [tool, raw, expected] of cases) {
      const once = validateInput(tool.inputSchema, raw);
      expect(once).toEqual(expected);
      expect(validateInput(tool.inputSchema, once)).toEqual(once);
    }
  });
});

describe('the name filter of list_participants and list_funds (spec/tools/01 and 02)', () => {
  let t: TestDatabase;
  beforeEach(() => {
    t = createTestDatabase();
    const insertParticipant = t.db.prepare('INSERT INTO participants (id, nonprofit_id, name, created_at) VALUES (?, ?, ?, ?)');
    const insertFund = t.db.prepare(
      'INSERT INTO funds (id, nonprofit_id, name, allocation_cents, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    const now = '2026-12-08T10:00:00.000Z';
    // Names with the two LIKE wildcards in them, and two with the same name (the id orders them).
    insertParticipant.run('a_p_percent', 'nonprofit_a', '100% Match', now);
    insertParticipant.run('a_p_under', 'nonprofit_a', 'Under_Score', now);
    insertParticipant.run('a_p_twin_2', 'nonprofit_a', 'Twin Name', now);
    insertParticipant.run('a_p_twin_1', 'nonprofit_a', 'Twin Name', now);
    insertFund.run('a_f_percent', 'nonprofit_a', '100% Fund', 1000, now);
    insertFund.run('a_f_under', 'nonprofit_a', 'Under_Score Fund', 1000, now);
    insertFund.run('a_f_twin_2', 'nonprofit_a', 'Twin Fund', 1000, now);
    insertFund.run('a_f_twin_1', 'nonprofit_a', 'Twin Fund', 1000, now);
  });
  afterEach(() => t.cleanup());

  const participantIds = (name?: string) =>
    callTool(t.db, listParticipantsTool, CALLER, name === undefined ? {} : { name }).participants.map((p) => p.id);
  const fundIds = (name?: string) =>
    callTool(t.db, listFundsTool, CALLER, name === undefined ? {} : { name }).funds.map((f) => f.id);

  it('keeps the records whose name contains the text, ignoring letter case (spec examples 1)', () => {
    expect(participantIds('ram')).toEqual(['a_participant_1']);
    expect(participantIds('RAMESH kumar')).toEqual(['a_participant_1']);
    expect(participantIds('  ram  ')).toEqual(['a_participant_1']); // trimmed first
    expect(participantIds('nobody')).toEqual([]);
    expect(fundIds('housing')).toEqual(['a_fund_1']);
    expect(fundIds('TRANSPORTATION')).toEqual(['a_fund_2']);
    expect(fundIds('nothing')).toEqual([]);
  });

  it('matches plain text: % and _ have no special meaning', () => {
    // The character itself is found where it really is ...
    expect(participantIds('%')).toEqual(['a_p_percent']);
    expect(participantIds('_')).toEqual(['a_p_under']);
    expect(fundIds('%')).toEqual(['a_f_percent']);
    expect(fundIds('_')).toEqual(['a_f_under']);
    // ... and it is not a pattern. As a LIKE pattern, "r_m" would find "Ramesh", "r%k" would find
    // "Ramesh Kumar", "h_u" would find "Housing" and "g%t" would find "Housing Assistance Grant".
    expect(participantIds('r_m')).toEqual([]);
    expect(participantIds('r%k')).toEqual([]);
    expect(fundIds('h_u')).toEqual([]);
    expect(fundIds('g%t')).toEqual([]);
  });

  it('orders by name, then by id', () => {
    expect(participantIds()).toEqual([
      'a_p_percent', // "100% Match"
      'a_participant_2', // "Alicia Brooks"
      'a_participant_1', // "Ramesh Kumar"
      'a_p_twin_1', // "Twin Name" ...
      'a_p_twin_2', // ... the same name, ordered by id
      'a_p_under', // "Under_Score"
    ]);
    expect(fundIds()).toEqual(['a_f_percent', 'a_fund_1', 'a_fund_2', 'a_f_twin_1', 'a_f_twin_2', 'a_f_under']);
  });
});

describe('list_requests filters and order (spec/tools/08)', () => {
  let t: TestDatabase;
  // The three requests of the spec's examples ("a_manager_1 (nonprofit A), which has three requests").
  const APPROVED = '3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47';
  const PENDING = '9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f';
  const REJECTED = 'c1a2e4f6-8b0d-4c2e-a4f6-8b0d2c4e6f80';

  beforeEach(() => {
    t = createTestDatabase();
    insertRequest(t.db, { id: APPROVED, status: 'APPROVED', createdAt: '2026-12-08T10:00:00.000Z', decidedAt: '2026-12-08T10:05:00.000Z' });
    insertRequest(t.db, {
      id: PENDING,
      participantId: 'a_participant_2',
      fundId: 'a_fund_2',
      purpose: 'Bus passes',
      amountCents: 40000,
      createdAt: '2026-12-08T10:20:00.000Z',
    });
    insertRequest(t.db, {
      id: REJECTED,
      status: 'REJECTED',
      amountCents: 15000,
      createdAt: '2026-12-08T10:30:00.000Z',
      rejectionReason: "Outside this fund's purpose",
    });
  });
  afterEach(() => t.cleanup());

  const ids = (raw: unknown) => callTool(t.db, listRequestsTool, CALLER, raw).requests.map((r) => r.id);

  it('without a filter lists everything, newest first (example 3)', () => {
    expect(ids({})).toEqual([REJECTED, PENDING, APPROVED]);
  });

  it('filters by status, fund or participant, and the filters combine with AND (examples 1, 2, 5)', () => {
    expect(ids({ status: 'PENDING' })).toEqual([PENDING]);
    expect(ids({ status: 'APPROVED', fund_id: 'a_fund_1' })).toEqual([APPROVED]);
    expect(ids({ status: 'APPROVED', fund_id: 'a_fund_2' })).toEqual([]);
    expect(ids({ fund_id: 'a_fund_2' })).toEqual([PENDING]);
    expect(ids({ participant_id: 'a_participant_2' })).toEqual([PENDING]);
    expect(ids({ participant_id: 'a_participant_1', status: 'REJECTED' })).toEqual([REJECTED]);
    expect(ids({ status: 'PAID' })).toEqual([]);
  });

  it('returns the request object of 00-common.md, with the names looked up (example 1)', () => {
    expect(callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING' })).toEqual({
      requests: [
        {
          id: PENDING,
          status: 'PENDING',
          participant_id: 'a_participant_2',
          participant_name: 'Alicia Brooks',
          fund_id: 'a_fund_2',
          fund_name: 'Transportation Fund',
          purpose: 'Bus passes',
          amount: '400.00',
          created_by: 'a_caseworker_1',
          created_at: '2026-12-08T10:20:00.000Z',
          decided_by: null,
          decided_at: null,
          paid_by: null,
          paid_at: null,
          rejection_reason: null,
        },
      ],
      has_more: false,
    });
  });
});

describe('get_request returns who decided and paid it, and the rejection reason (REQ-4, REQ-7)', () => {
  let t: TestDatabase;
  beforeEach(() => {
    t = createTestDatabase();
  });
  afterEach(() => t.cleanup());

  it('a rejected request carries its reason, a paid one its payer and time', () => {
    insertRequest(t.db, { id: 'rejected-1', status: 'REJECTED', rejectionReason: "Outside this fund's purpose" });
    insertRequest(t.db, { id: 'paid-1', status: 'PAID', paidAt: '2026-12-08T10:10:00.000Z' });
    insertRequest(t.db, { id: 'rejected-2', status: 'REJECTED' }); // no reason given

    expect(callTool(t.db, getRequestTool, CALLER, { request_id: 'rejected-1' }).request).toMatchObject({
      status: 'REJECTED',
      decided_by: 'a_manager_1',
      decided_at: '2026-12-08T10:05:00.000Z',
      rejection_reason: "Outside this fund's purpose",
    });
    expect(callTool(t.db, getRequestTool, CALLER, { request_id: 'paid-1' }).request).toMatchObject({
      status: 'PAID',
      decided_by: 'a_manager_1',
      paid_by: 'a_finance_1',
      paid_at: '2026-12-08T10:10:00.000Z',
      rejection_reason: null,
    });
    expect(callTool(t.db, getRequestTool, CALLER, { request_id: 'rejected-2' }).request.rejection_reason).toBeNull();
  });

  it('an unknown id is 404 NOT_FOUND', () => {
    const error = callToolError(t.db, getRequestTool, CALLER, { request_id: 'x'.repeat(64) });
    expect(error.status).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
  });
});

describe('get_funding_summary: dollars out, cents inside (FUND-1, FUND-8)', () => {
  let t: TestDatabase;
  beforeEach(() => {
    t = createTestDatabase();
  });
  afterEach(() => t.cleanup());

  const summary = (fundId: string) => callTool(t.db, getFundingSummaryTool, CALLER, { fund_id: fundId }).fund;

  it('a fund nobody has touched has its whole allocation available (AC-01 step 0)', () => {
    expect(summary('a_fund_1')).toEqual({
      id: 'a_fund_1',
      name: 'Housing Assistance Grant',
      allocation: '10000.00',
      committed: '0.00',
      paid: '0.00',
      available: '10000.00',
    });
  });

  it('available is allocation - committed - paid, every amount with two decimals', () => {
    t.db.prepare('UPDATE funds SET committed_cents = 40000 WHERE id = ?').run('a_fund_2'); // the state of AC-03
    expect(summary('a_fund_2')).toEqual({
      id: 'a_fund_2',
      name: 'Transportation Fund',
      allocation: '500.00',
      committed: '400.00',
      paid: '0.00',
      available: '100.00',
    });

    t.db.prepare('UPDATE funds SET committed_cents = 5, paid_cents = 1010 WHERE id = ?').run('a_fund_1');
    expect(summary('a_fund_1')).toMatchObject({ committed: '0.05', paid: '10.10', available: '9989.85' });

    t.db.prepare('UPDATE funds SET committed_cents = 0, paid_cents = 50000 WHERE id = ?').run('a_fund_2'); // spent in full
    expect(summary('a_fund_2')).toMatchObject({ committed: '0.00', paid: '500.00', available: '0.00' });
  });

  it('an unknown fund is 404 NOT_FOUND', () => {
    const error = callToolError(t.db, getFundingSummaryTool, CALLER, { fund_id: 'no_such_fund' });
    expect(error.status).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
  });
});

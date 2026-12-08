import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toErrorBody, validateInput, type ErrorBody } from '../../src/core/errors.js';
import { createRequestTool } from '../../src/tools/create-request.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  callTool,
  expectFundTotalsMatchRequests,
  fails,
  fundLine,
  listRequests,
  ok,
  requestCount,
} from '../helpers/t4-tools.js';

// AC-21 · Invalid input changes nothing (INPUT-1, INPUT-3, INPUT-5, SYS-1), spec/acceptance.md:
//   a_caseworker_1 calls create_request with one invalid field at a time:
//     amount           "0", "0.00", "-5", "10.999", "abc", "", "1000000000", the JSON number 300
//     purpose          "", "   ", 201 characters
//     idempotency_key  missing, 7 characters, 65 characters
//     participant_id   missing
//   Each call fails with 400 VALIDATION_ERROR. Afterwards list_requests is empty.
// The table is counted too: list_requests shows the caller's nonprofit only, the count covers all.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.cleanup());

const VALID = {
  participant_id: 'a_participant_1',
  fund_id: 'a_fund_1',
  amount: '300.00',
  purpose: 'Rent for March',
  idempotency_key: 'a3c5e7f9-1b2d-4e6f-8a0c-4d6f8b0a2c4e',
};

function without(field: keyof typeof VALID): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...VALID };
  delete copy[field];
  return copy;
}

const INVALID: Array<[string, unknown]> = [
  ['amount "0"', { ...VALID, amount: '0' }],
  ['amount "0.00"', { ...VALID, amount: '0.00' }],
  ['amount "-5"', { ...VALID, amount: '-5' }],
  ['amount "10.999"', { ...VALID, amount: '10.999' }],
  ['amount "abc"', { ...VALID, amount: 'abc' }],
  ['amount ""', { ...VALID, amount: '' }],
  ['amount "1000000000"', { ...VALID, amount: '1000000000' }],
  ['amount as the JSON number 300', { ...VALID, amount: 300 }],
  ['purpose ""', { ...VALID, purpose: '' }],
  ['purpose "   "', { ...VALID, purpose: '   ' }],
  ['purpose of 201 characters', { ...VALID, purpose: 'p'.repeat(201) }],
  ['idempotency_key missing', without('idempotency_key')],
  ['idempotency_key of 7 characters', { ...VALID, idempotency_key: 'k'.repeat(7) }],
  ['idempotency_key of 65 characters', { ...VALID, idempotency_key: 'k'.repeat(65) }],
  ['participant_id missing', without('participant_id')],
];

function validationError(raw: unknown): ErrorBody | undefined {
  try {
    validateInput(createRequestTool.inputSchema, raw);
    return undefined;
  } catch (err) {
    return toErrorBody(err);
  }
}

describe('AC-21: invalid input changes nothing', () => {
  it('control: the valid input, and inputs right at each limit, pass validation', () => {
    for (const raw of [
      VALID,
      { ...VALID, amount: '0.01' },
      { ...VALID, amount: '999999999.99' },
      { ...VALID, purpose: 'p'.repeat(200) },
      { ...VALID, idempotency_key: 'k'.repeat(8) },
      { ...VALID, idempotency_key: 'k'.repeat(64) },
    ]) {
      expect(validationError(raw), JSON.stringify(raw)).toBeUndefined();
    }
  });

  it.each(INVALID)('AC-21: %s gives 400 VALIDATION_ERROR', (_label, raw) => {
    const error = validationError(raw);

    expect(error).toBeDefined();
    expect({ status: error?.status, code: error?.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('AC-21: after every invalid call, list_requests is empty and no fund total changed', () => {
    for (const [, raw] of INVALID) {
      fails(callTool(t.db, 'a_caseworker_1', createRequestTool, raw), 400, 'VALIDATION_ERROR');
    }

    expect(ok(listRequests(t.db, {}, 'a_caseworker_1'))).toEqual({ requests: [], has_more: false });
    expect(requestCount(t.db)).toBe(0);
    expect(fundLine(t.db, 'a_fund_1')).toBe('0.00 / 0.00 / 10000.00');
    expect(fundLine(t.db, 'a_fund_2')).toBe('0.00 / 0.00 / 500.00');
    expect(fundLine(t.db, 'b_fund_1')).toBe('0.00 / 0.00 / 8000.00');
    expectFundTotalsMatchRequests(t.db);
  });
});

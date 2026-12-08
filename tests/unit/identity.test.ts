import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { toErrorBody, type ErrorBody } from '../../src/core/errors.js';
import { resolveCaller } from '../../src/core/identity.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';

// T2 gate: the identity cases of AC-18 (spec/acceptance.md), checked on resolveCaller against a
// fresh seeded database. The same cases through MCP belong to T5.

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => {
  t.cleanup();
});

/** The error body of a call that should fail, or undefined if it did not fail. */
function errorOf(call: () => unknown): ErrorBody | undefined {
  try {
    call();
  } catch (error) {
    return toErrorBody(error);
  }
  return undefined;
}

describe('AC-18: missing or unknown identity', () => {
  const rejected: Array<[label: string, staffId: string | undefined]> = [
    ['not set', undefined],
    ['""', ''],
    ['"   "', '   '],
    ['"nobody"', 'nobody'],
    ['"A_MANAGER_1" (case)', 'A_MANAGER_1'],
  ];

  it.each(rejected)('AC-18: STAFF_ID %s fails with 401 UNAUTHENTICATED', (_label, staffId) => {
    expect(errorOf(() => resolveCaller(t.db, staffId))).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
  });

  it('AC-18: STAFF_ID " a_manager_1 " works as a_manager_1', () => {
    expect(resolveCaller(t.db, ' a_manager_1 ')).toEqual({
      staffId: 'a_manager_1',
      role: 'program_manager',
      nonprofitId: 'nonprofit_a',
    });
  });

  it('AC-18: a staff id is matched exactly: other letter cases and partial ids fail with 401 UNAUTHENTICATED', () => {
    for (const staffId of ['A_manager_1', 'a_Manager_1', 'a_manager_', 'a_manager_1x', 'a_manager_1%', 'a manager 1']) {
      expect(errorOf(() => resolveCaller(t.db, staffId)), staffId).toMatchObject({
        status: 401,
        code: 'UNAUTHENTICATED',
      });
    }
  });

  it('AC-18: surrounding tabs and new lines are ignored like spaces', () => {
    expect(resolveCaller(t.db, '\ta_manager_1\n').staffId).toBe('a_manager_1');
  });

  // spec/database/02-staff.md → "Seed data": each staff member's role and nonprofit come from their row (AUTH-1).
  const seedStaff: Array<[staffId: string, role: string, nonprofitId: string]> = [
    ['a_caseworker_1', 'case_worker', 'nonprofit_a'],
    ['a_manager_1', 'program_manager', 'nonprofit_a'],
    ['a_manager_2', 'program_manager', 'nonprofit_a'],
    ['a_finance_1', 'finance', 'nonprofit_a'],
    ['b_caseworker_1', 'case_worker', 'nonprofit_b'],
    ['b_manager_1', 'program_manager', 'nonprofit_b'],
    ['b_finance_1', 'finance', 'nonprofit_b'],
  ];

  it.each(seedStaff)('AC-18: STAFF_ID %s resolves to role %s in %s', (staffId, role, nonprofitId) => {
    expect(resolveCaller(t.db, staffId)).toEqual({ staffId, role, nonprofitId });
  });
});

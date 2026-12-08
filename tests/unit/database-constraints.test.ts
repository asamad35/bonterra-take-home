import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/connection.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';

// T1 gate: foreign keys are on; each CHECK, UNIQUE and composite FOREIGN KEY in spec/database/*.md
// rejects a bad row. Each test uses its own database, made by the real reset (schema and seed data).
//
// Every bad row differs from a row that is accepted (the "control" tests) in one way only, so the
// database error can only come from the constraint named in the test. The tests check the SQLite
// error code, never the message text.

type Row = Record<string, string | number | null>;

const T = '2026-12-08T10:00:00.000Z'; // any valid timestamp, for the rows these tests insert

// Rows that the database accepts. Their parents are rows of the seed data (see "Seed data" in spec/database/*.md).
const nonprofit: Row = { id: 'nonprofit_x', name: 'Test Nonprofit', created_at: T };
const staff: Row = { id: 'x_staff', nonprofit_id: 'nonprofit_a', name: 'Test Staff', role: 'case_worker', created_at: T };
const participant: Row = { id: 'x_participant', nonprofit_id: 'nonprofit_a', name: 'Test Participant', created_at: T };
const fund: Row = {
  id: 'x_fund',
  nonprofit_id: 'nonprofit_a',
  name: 'Test Fund',
  allocation_cents: 100,
  committed_cents: 0,
  paid_cents: 0,
  created_at: T,
};
const pending: Row = {
  id: 'x_request',
  nonprofit_id: 'nonprofit_a',
  participant_id: 'a_participant_1',
  fund_id: 'a_fund_1',
  purpose: 'Rent for March',
  amount_cents: 30000,
  idempotency_key: 'key-1',
  status: 'PENDING',
  created_by: 'a_caseworker_1',
  created_at: T,
  decided_by: null,
  decided_at: null,
  paid_by: null,
  paid_at: null,
  rejection_reason: null,
};
const approved: Row = { ...pending, status: 'APPROVED', decided_by: 'a_manager_1', decided_at: T };
const rejected: Row = { ...approved, status: 'REJECTED', rejection_reason: 'Not eligible' };
const paid: Row = { ...approved, status: 'PAID', paid_by: 'a_finance_1', paid_at: T };
// The same request (same idempotency key too) in nonprofit_b, with nonprofit_b's participant, fund and staff member.
const pendingInB: Row = {
  ...pending,
  id: 'x_request_b',
  nonprofit_id: 'nonprofit_b',
  participant_id: 'b_participant_1',
  fund_id: 'b_fund_1',
  created_by: 'b_caseworker_1',
};

const CHECK = 'SQLITE_CONSTRAINT_CHECK';
const FOREIGN_KEY = 'SQLITE_CONSTRAINT_FOREIGNKEY';
const NOT_NULL = 'SQLITE_CONSTRAINT_NOTNULL';
const PRIMARY_KEY = 'SQLITE_CONSTRAINT_PRIMARYKEY';
const UNIQUE = 'SQLITE_CONSTRAINT_UNIQUE';

function insert(db: Db, table: string, row: Row): void {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((column) => `@${column}`).join(', ')})`,
  ).run(row);
}

/** Runs `change` and returns the SQLite error code it fails with. Fails the test if the database accepts it. */
function rejectionCode(change: () => unknown): string {
  try {
    change();
  } catch (error) {
    if (error instanceof Database.SqliteError) return error.code;
    throw error;
  }
  throw new Error('The database accepted a change that it should have rejected');
}

/** The column lists of the indexes of `table` that satisfy `wanted` (a filter on the index_list row). */
function indexedColumns(db: Db, table: string, wanted: (index: { unique: number; origin: string }) => boolean) {
  const indexes = db.pragma(`index_list(${table})`) as Array<{ name: string; unique: number; origin: string }>;
  return indexes.filter(wanted).map((index) =>
    (db.pragma(`index_info(${index.name})`) as Array<{ seqno: number; name: string }>)
      .sort((a, b) => a.seqno - b.seqno)
      .map((column) => column.name),
  );
}

/** The foreign keys declared on `table`; a composite key is one entry with several columns. */
function foreignKeys(db: Db, table: string) {
  const rows = db.pragma(`foreign_key_list(${table})`) as Array<{
    id: number;
    seq: number;
    table: string;
    from: string;
    to: string;
  }>;
  const keys = new Map<number, { table: string; from: string[]; to: string[] }>();
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const key = keys.get(row.id) ?? { table: row.table, from: [], to: [] };
    key.from.push(row.from);
    key.to.push(row.to);
    keys.set(row.id, key);
  }
  return [...keys.values()];
}

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => {
  t.cleanup();
});

describe('foreign keys are on (database/00-connection-setup.md, "Verified by tests")', () => {
  it('a request with a fund_id that does not exist is rejected', () => {
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, fund_id: 'no_such_fund' }))).toBe(FOREIGN_KEY);
  });

  it('control: a connection with foreign_keys OFF accepts that same row, so the rejection above comes from the setting', () => {
    const unchecked = new Database(t.path);
    try {
      unchecked.pragma('foreign_keys = OFF');
      expect(() => insert(unchecked, 'requests', { ...pending, fund_id: 'no_such_fund' })).not.toThrow();
    } finally {
      unchecked.close();
    }
  });
});

describe('control: valid rows are accepted', () => {
  it.each([
    ['a nonprofit', 'nonprofits', nonprofit],
    ['a staff member', 'staff', staff],
    ['a participant', 'participants', participant],
    ['a fund', 'funds', fund],
    ['a PENDING request', 'requests', pending],
    ['an APPROVED request', 'requests', approved],
    ['a REJECTED request with a reason', 'requests', rejected],
    ['a REJECTED request without a reason (given only if the manager gives one)', 'requests', { ...rejected, rejection_reason: null }],
    ['a PAID request', 'requests', paid],
    ['a PENDING request in nonprofit_b, with nonprofit_b\'s participant, fund and staff member', 'requests', pendingInB],
  ] as Array<[string, string, Row]>)('accepts %s', (_what, table, row) => {
    expect(() => insert(t.db, table, row)).not.toThrow();
  });

  it('a fund inserted without totals starts with committed_cents 0 and paid_cents 0 (column defaults)', () => {
    const { committed_cents: _committed, paid_cents: _paid, ...withoutTotals } = fund;
    insert(t.db, 'funds', withoutTotals);
    expect(t.db.prepare('SELECT committed_cents, paid_cents FROM funds WHERE id = ?').get('x_fund')).toEqual({
      committed_cents: 0,
      paid_cents: 0,
    });
  });
});

describe('plain FOREIGN KEY: a row pointing at a missing record is rejected', () => {
  it.each([
    ['staff.nonprofit_id -> nonprofits', 'staff', staff, 'nonprofit_id'],
    ['participants.nonprofit_id -> nonprofits', 'participants', participant, 'nonprofit_id'],
    ['funds.nonprofit_id -> nonprofits', 'funds', fund, 'nonprofit_id'],
    ['requests.created_by -> staff', 'requests', pending, 'created_by'],
    ['requests.decided_by -> staff', 'requests', approved, 'decided_by'],
    ['requests.paid_by -> staff', 'requests', paid, 'paid_by'],
    // The two composite keys reject this row as well, so only the rejection itself is checked.
    ['requests.nonprofit_id -> nonprofits', 'requests', pending, 'nonprofit_id'],
  ] as Array<[string, string, Row, string]>)('%s', (_name, table, row, column) => {
    expect(rejectionCode(() => insert(t.db, table, { ...row, [column]: 'no_such_record' }))).toBe(FOREIGN_KEY);
  });
});

describe('composite FOREIGN KEY (fund_id, nonprofit_id) -> funds, (participant_id, nonprofit_id) -> participants', () => {
  it('rejects a request that points at a fund of another nonprofit', () => {
    // b_fund_1 exists, but not in nonprofit_a: a plain foreign key on fund_id would accept this row.
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, fund_id: 'b_fund_1' }))).toBe(FOREIGN_KEY);
  });

  it('rejects a request that points at a participant of another nonprofit', () => {
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, participant_id: 'b_participant_1' }))).toBe(
      FOREIGN_KEY,
    );
  });

  it('rejects a request whose own nonprofit_id differs from the nonprofit of its fund and participant', () => {
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, nonprofit_id: 'nonprofit_b' }))).toBe(
      FOREIGN_KEY,
    );
  });

  it('are declared on requests, each with its (id, nonprofit_id) pair as the parent key', () => {
    expect(foreignKeys(t.db, 'requests')).toEqual(
      expect.arrayContaining([
        { table: 'funds', from: ['fund_id', 'nonprofit_id'], to: ['id', 'nonprofit_id'] },
        { table: 'participants', from: ['participant_id', 'nonprofit_id'], to: ['id', 'nonprofit_id'] },
      ]),
    );
  });

  // Every row that breaks this key breaks the two composite keys as well, so a rejected row cannot
  // show that it exists. The column table of spec/database/05-requests.md lists it, so check the declaration.
  it('requests.nonprofit_id is also declared as a foreign key to nonprofits (id)', () => {
    expect(foreignKeys(t.db, 'requests')).toContainEqual({ table: 'nonprofits', from: ['nonprofit_id'], to: ['id'] });
  });
});

describe('staff CHECK (role IN (case_worker, program_manager, finance))', () => {
  it.each(['admin', 'CASE_WORKER', ''])('rejects "%s"', (role) => {
    expect(rejectionCode(() => insert(t.db, 'staff', { ...staff, role }))).toBe(CHECK);
  });

  it.each(['case_worker', 'program_manager', 'finance'])('accepts %s', (role) => {
    expect(() => insert(t.db, 'staff', { ...staff, role })).not.toThrow();
  });
});

describe('funds CHECKs', () => {
  it('CHECK (allocation_cents > 0): rejects an allocation of 0', () => {
    expect(rejectionCode(() => insert(t.db, 'funds', { ...fund, allocation_cents: 0 }))).toBe(CHECK);
  });

  it('CHECK (committed_cents >= 0): rejects a negative committed total', () => {
    expect(rejectionCode(() => insert(t.db, 'funds', { ...fund, committed_cents: -1 }))).toBe(CHECK);
  });

  it('CHECK (paid_cents >= 0): rejects a negative paid total', () => {
    expect(rejectionCode(() => insert(t.db, 'funds', { ...fund, paid_cents: -1 }))).toBe(CHECK);
  });

  it('CHECK (committed_cents + paid_cents <= allocation_cents): rejects a fund that is overspent', () => {
    // 60 + 50 > 100, while each total on its own is valid.
    expect(rejectionCode(() => insert(t.db, 'funds', { ...fund, committed_cents: 60, paid_cents: 50 }))).toBe(CHECK);
  });

  it('CHECK (committed_cents + paid_cents <= allocation_cents): accepts a fund that is spent exactly', () => {
    expect(() => insert(t.db, 'funds', { ...fund, committed_cents: 60, paid_cents: 40 })).not.toThrow();
  });

  it('CHECK (committed_cents + paid_cents <= allocation_cents): rejects an UPDATE that would overspend a fund', () => {
    // a_fund_2 has an allocation of 50000 cents. Reserving 50001 is what a bug in the approval code would do.
    const reserve = () =>
      t.db.prepare('UPDATE funds SET committed_cents = committed_cents + 50001 WHERE id = ?').run('a_fund_2');
    expect(rejectionCode(reserve)).toBe(CHECK);
    expect(t.db.prepare('SELECT committed_cents FROM funds WHERE id = ?').get('a_fund_2')).toEqual({
      committed_cents: 0,
    });
  });
});

describe('requests CHECKs', () => {
  it.each([0, -1])('CHECK (amount_cents > 0): rejects an amount of %i', (amountCents) => {
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, amount_cents: amountCents }))).toBe(CHECK);
  });

  it.each(['DONE', 'approved', ''])(
    "CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'PAID')): rejects the status \"%s\"",
    (status) => {
      // decided_at is set, so the other status CHECKs have nothing to say about this row.
      expect(rejectionCode(() => insert(t.db, 'requests', { ...approved, status }))).toBe(CHECK);
    },
  );

  it("CHECK ((status = 'PENDING') = (decided_at IS NULL)): rejects a PENDING request that has decided_at", () => {
    const row = { ...pending, decided_by: 'a_manager_1', decided_at: T };
    expect(rejectionCode(() => insert(t.db, 'requests', row))).toBe(CHECK);
  });

  it.each([
    ['APPROVED', approved],
    ['REJECTED', rejected],
    ['PAID', paid],
  ] as Array<[string, Row]>)(
    "CHECK ((status = 'PENDING') = (decided_at IS NULL)): rejects a request with status %s and no decided_at",
    (_status, row) => {
      expect(rejectionCode(() => insert(t.db, 'requests', { ...row, decided_at: null }))).toBe(CHECK);
    },
  );

  it("CHECK ((status = 'PENDING') = (decided_at IS NULL)): rejects an UPDATE to APPROVED that leaves decided_at empty", () => {
    insert(t.db, 'requests', pending);
    const approveWithoutDecidedAt = () =>
      t.db.prepare("UPDATE requests SET status = 'APPROVED' WHERE id = ?").run('x_request');
    expect(rejectionCode(approveWithoutDecidedAt)).toBe(CHECK);
    expect(t.db.prepare('SELECT status FROM requests WHERE id = ?').get('x_request')).toEqual({ status: 'PENDING' });
  });

  it("CHECK ((status = 'PAID') = (paid_at IS NOT NULL)): rejects a PAID request without paid_at", () => {
    expect(rejectionCode(() => insert(t.db, 'requests', { ...paid, paid_at: null }))).toBe(CHECK);
  });

  it.each([
    ['APPROVED', approved],
    ['REJECTED', rejected],
  ] as Array<[string, Row]>)(
    "CHECK ((status = 'PAID') = (paid_at IS NOT NULL)): rejects a request with status %s and a paid_at",
    (_status, row) => {
      expect(rejectionCode(() => insert(t.db, 'requests', { ...row, paid_by: 'a_finance_1', paid_at: T }))).toBe(CHECK);
    },
  );

  it.each([
    ['PENDING', pending],
    ['APPROVED', approved],
    ['PAID', paid],
  ] as Array<[string, Row]>)(
    "CHECK (rejection_reason IS NULL OR status = 'REJECTED'): rejects a reason on a request with status %s",
    (_status, row) => {
      expect(rejectionCode(() => insert(t.db, 'requests', { ...row, rejection_reason: 'Not eligible' }))).toBe(CHECK);
    },
  );
});

describe('UNIQUE constraints', () => {
  it('requests UNIQUE (nonprofit_id, idempotency_key): rejects a second request with the same key in one nonprofit', () => {
    insert(t.db, 'requests', pending);
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, id: 'x_request_2' }))).toBe(UNIQUE);
  });

  it('requests UNIQUE (nonprofit_id, idempotency_key): accepts the same key in another nonprofit', () => {
    insert(t.db, 'requests', pending);
    expect(pendingInB.idempotency_key).toBe(pending.idempotency_key);
    expect(() => insert(t.db, 'requests', pendingInB)).not.toThrow();
  });

  it('requests UNIQUE (nonprofit_id, idempotency_key): accepts a different key in the same nonprofit', () => {
    insert(t.db, 'requests', pending);
    expect(() => insert(t.db, 'requests', { ...pending, id: 'x_request_2', idempotency_key: 'key-2' })).not.toThrow();
  });

  // The primary key already makes id unique, so a repeated (id, nonprofit_id) pair is refused by the
  // primary key or by the UNIQUE constraint, whichever SQLite checks first. What the UNIQUE
  // constraint adds is the parent key that the composite foreign keys need: see the next test.
  it.each([
    ['participants', participant],
    ['funds', fund],
  ] as Array<[string, Row]>)('%s UNIQUE (id, nonprofit_id): rejects a repeated pair', (table, row) => {
    insert(t.db, table, row);
    expect([PRIMARY_KEY, UNIQUE]).toContain(rejectionCode(() => insert(t.db, table, row)));
  });

  it.each([
    ['participants', ['id', 'nonprofit_id']],
    ['funds', ['id', 'nonprofit_id']],
    ['requests', ['nonprofit_id', 'idempotency_key']],
  ] as Array<[string, string[]]>)('%s has a UNIQUE constraint on %j', (table, columns) => {
    // origin 'u' is a UNIQUE constraint; the primary key has origin 'pk'.
    const uniqueConstraints = indexedColumns(t.db, table, (index) => index.unique === 1 && index.origin === 'u');
    expect(uniqueConstraints).toContainEqual(columns);
  });

  // Each id below already exists in the seed data.
  it.each([
    ['nonprofits', 'nonprofit_a', { ...nonprofit, id: 'nonprofit_a' }],
    ['staff', 'a_manager_1', { ...staff, id: 'a_manager_1' }],
    // Another nonprofit's copy of the id: only the primary key refuses it, not UNIQUE (id, nonprofit_id).
    ['participants', 'a_participant_1', { ...participant, id: 'a_participant_1', nonprofit_id: 'nonprofit_b' }],
    ['funds', 'a_fund_1', { ...fund, id: 'a_fund_1', nonprofit_id: 'nonprofit_b' }],
  ] as Array<[string, string, Row]>)('%s PRIMARY KEY (id): rejects the repeated id %s', (table, _id, row) => {
    expect(rejectionCode(() => insert(t.db, table, row))).toBe(PRIMARY_KEY);
  });

  it('requests PRIMARY KEY (id): rejects a repeated id', () => {
    insert(t.db, 'requests', pending);
    // A new idempotency key, so that only the primary key is violated.
    expect(rejectionCode(() => insert(t.db, 'requests', { ...pending, idempotency_key: 'key-2' }))).toBe(PRIMARY_KEY);
  });
});

describe('NOT NULL: every required column rejects NULL', () => {
  // Optional (nullable) columns of requests: decided_by, decided_at, paid_by, paid_at, rejection_reason.
  const optional = new Set(['decided_by', 'decided_at', 'paid_by', 'paid_at', 'rejection_reason']);
  const required = (table: string, row: Row): Array<[string, string, Row]> =>
    Object.keys(row)
      .filter((column) => table !== 'requests' || !optional.has(column))
      .map((column): [string, string, Row] => [table, column, row]);

  it.each([
    ...required('nonprofits', nonprofit),
    ...required('staff', staff),
    ...required('participants', participant),
    ...required('funds', fund),
    ...required('requests', pending),
  ])('%s.%s', (table, column, row) => {
    expect(rejectionCode(() => insert(t.db, table, { ...row, [column]: null }))).toBe(NOT_NULL);
  });

  it('control: the optional columns of requests accept NULL (the PENDING row has them all empty)', () => {
    expect(() => insert(t.db, 'requests', pending)).not.toThrow();
  });
});

describe('index', () => {
  it('requests has an index on (fund_id, status), for listing and for the funds invariant check', () => {
    expect(indexedColumns(t.db, 'requests', () => true)).toContainEqual(['fund_id', 'status']);
  });
});

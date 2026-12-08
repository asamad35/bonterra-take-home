import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/db/connection.js';
import { resetDatabase } from '../../src/db/reset.js';
import { createTempDbPath } from '../helpers/database.js';

// AC-23 · Reset is repeatable and separate (SYS-3), spec/acceptance.md:
//   row 1  Reset after some activity: no requests, all fund totals zero, seed records present.
//   row 2  Reset a second time: exactly the same state.
//   row 3  Database file deleted, server started: non-zero exit, the "run reset first" message,
//          no database file created.
//
// Rows 1 and 2 run the real `npm run reset`. The server is built in T5, so row 3 runs the startup
// check on its own, in a child process (the fixture next to this file); T6 repeats it with the real server.
// Every test works on its own database file under the OS temp directory (DB_PATH), never on
// data/community-bridge.db.

const PROJECT_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const TSX = join(PROJECT_ROOT, 'node_modules', '.bin', 'tsx');
const START_FIXTURE = fileURLToPath(new URL('./ac-23-start.fixture.ts', import.meta.url));
const RESET_SCRIPT = join(PROJECT_ROOT, 'src', 'db', 'reset.ts');
const RUN_RESET_FIRST = 'Run "npm run reset" first to create the schema and seed data.';

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});
function tempDbPath(): { path: string; folder: string } {
  const temp = createTempDbPath();
  cleanups.push(temp.cleanup);
  return { path: temp.path, folder: dirname(temp.path) };
}

function run(command: string, args: string[], env: { DB_PATH: string }, cwd: string) {
  return spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      // The Node that runs this test comes first, for npm, tsx and anything they start.
      PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
      ...env,
    },
  });
}
/** The real command from a user's point of view: `npm run reset`, with the database file in DB_PATH. */
const npmRunReset = (dbPath: string) => run('npm', ['run', 'reset'], { DB_PATH: dbPath }, PROJECT_ROOT);
/** The server's startup check, started from some other folder than the project. */
const startupCheck = (dbPath: string) => run(TSX, [START_FIXTURE], { DB_PATH: dbPath }, tmpdir());

function withDb<T>(path: string, use: (db: Db) => T): T {
  const db = openDatabase(path);
  try {
    return use(db);
  } finally {
    db.close();
  }
}

// The seed data, written out from the "Seed data" tables of spec/database/01 to 04 (not from the code).
const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
const SEED = {
  nonprofits: byId([
    { id: 'nonprofit_a', name: 'Community Bridge' },
    { id: 'nonprofit_b', name: 'Harbor Aid' },
  ]),
  staff: byId([
    { id: 'a_caseworker_1', nonprofit_id: 'nonprofit_a', name: 'Maya Torres', role: 'case_worker' },
    { id: 'a_manager_1', nonprofit_id: 'nonprofit_a', name: 'Priya Shah', role: 'program_manager' },
    { id: 'a_manager_2', nonprofit_id: 'nonprofit_a', name: 'Daniel Okafor', role: 'program_manager' },
    { id: 'a_finance_1', nonprofit_id: 'nonprofit_a', name: 'Lena Fischer', role: 'finance' },
    { id: 'b_caseworker_1', nonprofit_id: 'nonprofit_b', name: 'Sam Rivera', role: 'case_worker' },
    { id: 'b_manager_1', nonprofit_id: 'nonprofit_b', name: 'Grace Kim', role: 'program_manager' },
    { id: 'b_finance_1', nonprofit_id: 'nonprofit_b', name: 'Omar Haddad', role: 'finance' },
  ]),
  participants: byId([
    { id: 'a_participant_1', nonprofit_id: 'nonprofit_a', name: 'Ramesh Kumar' },
    { id: 'a_participant_2', nonprofit_id: 'nonprofit_a', name: 'Alicia Brooks' },
    { id: 'b_participant_1', nonprofit_id: 'nonprofit_b', name: 'Tom Nguyen' },
    { id: 'b_participant_2', nonprofit_id: 'nonprofit_b', name: 'Fatima Noor' },
  ]),
  // $10,000.00, $500.00 and $8,000.00 in cents; all totals start at zero.
  funds: byId([
    { id: 'a_fund_1', nonprofit_id: 'nonprofit_a', name: 'Housing Assistance Grant', allocation_cents: 1000000, committed_cents: 0, paid_cents: 0 },
    { id: 'a_fund_2', nonprofit_id: 'nonprofit_a', name: 'Transportation Fund', allocation_cents: 50000, committed_cents: 0, paid_cents: 0 },
    { id: 'b_fund_1', nonprofit_id: 'nonprofit_b', name: 'Utilities Relief Fund', allocation_cents: 800000, committed_cents: 0, paid_cents: 0 },
  ]),
};

/** Everything a reset decides: the schema and every row of every table. */
function snapshot(db: Db) {
  const rows = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
  return {
    schema: db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all(),
    nonprofits: rows('nonprofits'),
    staff: rows('staff'),
    participants: rows('participants'),
    funds: rows('funds'),
    requests: rows('requests'),
  };
}

/** Activity that changes the database in every way a reset must undo. */
function doSomeActivity(path: string): void {
  withDb(path, (db) => {
    db.exec(`
      INSERT INTO requests (id, nonprofit_id, participant_id, fund_id, purpose, amount_cents, idempotency_key, status, created_by, created_at)
        VALUES ('r1', 'nonprofit_a', 'a_participant_1', 'a_fund_1', 'Rent for March', 30000, 'k1', 'PENDING', 'a_caseworker_1', '2026-12-09T09:00:00.000Z');
      INSERT INTO requests (id, nonprofit_id, participant_id, fund_id, purpose, amount_cents, idempotency_key, status, created_by, created_at, decided_by, decided_at)
        VALUES ('r2', 'nonprofit_a', 'a_participant_2', 'a_fund_1', 'Bus pass', 20000, 'k2', 'APPROVED', 'a_caseworker_1', '2026-12-09T09:01:00.000Z', 'a_manager_1', '2026-12-09T09:02:00.000Z');
      UPDATE funds SET committed_cents = 20000 WHERE id = 'a_fund_1';
      UPDATE staff SET name = 'Changed' WHERE id = 'a_manager_1';
      INSERT INTO nonprofits (id, name, created_at) VALUES ('nonprofit_stray', 'Stray', '2026-12-09T09:00:00.000Z');
      CREATE TABLE leftover (x);
    `);
  });
}

describe('AC-23: reset is repeatable and separate', { timeout: 60_000 }, () => {
  it('AC-23 row 1: after some activity, npm run reset leaves no requests, all fund totals zero and the seed records', () => {
    const { path } = tempDbPath();
    expect(npmRunReset(path).status).toBe(0);
    doSomeActivity(path);
    // Control: the activity really changed the database, so the reset has something to undo.
    withDb(path, (db) => {
      expect(db.prepare('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 2 });
      expect(db.prepare("SELECT committed_cents FROM funds WHERE id = 'a_fund_1'").get()).toEqual({ committed_cents: 20000 });
    });

    const reset = npmRunReset(path);
    expect(reset.status).toBe(0);

    withDb(path, (db) => {
      expect(db.prepare('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT id, committed_cents, paid_cents FROM funds ORDER BY id').all()).toEqual([
        { id: 'a_fund_1', committed_cents: 0, paid_cents: 0 },
        { id: 'a_fund_2', committed_cents: 0, paid_cents: 0 },
        { id: 'b_fund_1', committed_cents: 0, paid_cents: 0 },
      ]);
      expect(db.prepare('SELECT id, name FROM nonprofits ORDER BY id').all()).toEqual(SEED.nonprofits);
      expect(db.prepare('SELECT id, nonprofit_id, name, role FROM staff ORDER BY id').all()).toEqual(SEED.staff);
      expect(db.prepare('SELECT id, nonprofit_id, name FROM participants ORDER BY id').all()).toEqual(SEED.participants);
      expect(
        db.prepare('SELECT id, nonprofit_id, name, allocation_cents, committed_cents, paid_cents FROM funds ORDER BY id').all(),
      ).toEqual(SEED.funds);
      // Nothing from the activity is left, including the table and the stray row it added.
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'leftover'").all()).toEqual([]);
    });
  });

  it('AC-23 row 1: seed rows carry a valid timestamp in the format of every *_at column (ISO 8601 UTC, milliseconds)', () => {
    const { path } = tempDbPath();
    expect(npmRunReset(path).status).toBe(0);
    withDb(path, (db) => {
      for (const table of ['nonprofits', 'staff', 'participants', 'funds']) {
        const rows = db.prepare(`SELECT created_at FROM ${table}`).all() as Array<{ created_at: string }>;
        expect(rows.length, table).toBeGreaterThan(0);
        for (const { created_at } of rows) {
          expect(created_at, table).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
          expect(new Date(created_at).toISOString(), table).toBe(created_at);
        }
      }
    });
  });

  it('AC-23 row 2: a second reset, and a third after activity, give exactly the same state (schema and every row)', () => {
    const { path } = tempDbPath();
    expect(npmRunReset(path).status).toBe(0);
    const first = withDb(path, snapshot);
    expect(first.staff).toHaveLength(7); // the snapshot is not an empty comparison

    expect(npmRunReset(path).status).toBe(0);
    const second = withDb(path, snapshot);

    doSomeActivity(path);
    expect(withDb(path, snapshot)).not.toEqual(first);
    expect(npmRunReset(path).status).toBe(0);
    const third = withDb(path, snapshot);

    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('AC-23 row 3: with the database file deleted, the startup check exits non-zero with the "run reset first" message and creates no file', () => {
    const { path, folder } = tempDbPath();
    expect(npmRunReset(path).status).toBe(0);
    expect(existsSync(path)).toBe(true);
    rmSync(path);
    expect(readdirSync(folder)).toEqual([]); // deleted, and no -wal or -shm file left behind

    const result = startupCheck(path);

    expect(result.signal).toBeNull();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(`Database not found at ${path}\n${RUN_RESET_FIRST}\n`);
    expect(result.stdout).toBe(''); // nothing on stdout: that is the protocol channel
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('AC-23 row 3: when even the folder is missing, nothing is created, not even the folder', () => {
    const { folder } = tempDbPath();
    const path = join(folder, 'data', 'community-bridge.db');

    const result = startupCheck(path);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(`Database not found at ${path}\n${RUN_RESET_FIRST}\n`);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('AC-23: startup opens the existing database as it is; it never creates, resets or seeds', () => {
    const { path, folder } = tempDbPath();
    expect(npmRunReset(path).status).toBe(0);
    doSomeActivity(path);
    const before = withDb(path, snapshot);

    const result = startupCheck(path);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe('');
    expect(withDb(path, snapshot)).toEqual(before); // the activity is still there: not reset
    expect(readdirSync(folder)).toEqual(['test.db']); // no other file
  });

  it('AC-23: a stale -wal, -shm and -journal file next to the database is gone after a reset, and its old data is not in the new database', () => {
    const { path, folder } = tempDbPath();
    resetDatabase(path);
    // A real stale WAL: copy the write-ahead log of a database that holds a request, while that
    // database is still open, then put the copy back next to the database after it is closed.
    const stale = join(folder, 'stale-wal');
    const old = openDatabase(path);
    old.exec(`
      INSERT INTO requests (id, nonprofit_id, participant_id, fund_id, purpose, amount_cents, idempotency_key, status, created_by, created_at)
        VALUES ('r1', 'nonprofit_a', 'a_participant_1', 'a_fund_1', 'Rent for March', 30000, 'k1', 'PENDING', 'a_caseworker_1', '2026-12-09T09:00:00.000Z');
    `);
    copyFileSync(`${path}-wal`, stale);
    old.close();

    // Control: the stale log is live. Next to another database that has content, SQLite replays it,
    // and the request appears there. This is what a reset must never allow.
    const other = tempDbPath();
    resetDatabase(other.path);
    copyFileSync(stale, `${other.path}-wal`);
    expect(withDb(other.path, (db) => db.prepare('SELECT COUNT(*) AS n FROM requests').get())).toEqual({ n: 1 });

    copyFileSync(stale, `${path}-wal`);
    writeFileSync(`${path}-shm`, 'stale');
    writeFileSync(`${path}-journal`, 'stale');

    resetDatabase(path);

    expect(withDb(path, (db) => db.prepare('SELECT COUNT(*) AS n FROM requests').get())).toEqual({ n: 0 });
    expect(readdirSync(folder).sort()).toEqual(['stale-wal', 'test.db']); // none of the three side files remains
  });

  it('AC-23: npm run reset creates the folder of the database if it is missing', () => {
    const { folder } = tempDbPath();
    const nested = join(folder, 'data', 'community-bridge.db');

    expect(npmRunReset(nested).status).toBe(0);

    expect(readdirSync(join(folder, 'data'))).toEqual(['community-bridge.db']);
    expect(withDb(nested, (db) => db.prepare('SELECT COUNT(*) AS n FROM staff').get())).toEqual({ n: 7 });
  });

  it('AC-23: the reset command writes nothing to stdout, only to stderr (SYS-4)', () => {
    const { path } = tempDbPath();

    // Run directly: through npm, npm itself prints a banner on stdout.
    const result = run(TSX, [RESET_SCRIPT], { DB_PATH: path }, tmpdir());

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(path);
  });
});

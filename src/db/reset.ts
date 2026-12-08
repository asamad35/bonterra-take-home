import { mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, resolveDbPath, type Db } from './connection.js';

// `npm run reset` (spec/operations.md, SYS-3): deletes the database, creates the schema, loads the
// seed data. Running it any number of times gives the same starting state. The server never does
// any of this; at startup it only opens the existing file.

// One fixed timestamp for every seed row, so two resets give identical rows (SYS-3, AC-23).
// ISO 8601 UTC with milliseconds, like every *_at column.
const SEED_CREATED_AT = '2026-12-08T10:00:00.000Z';

// Seed data: spec/database/01-nonprofits.md to 04-funds.md. Requests have no seed.
// Money is integer cents: $10,000.00 is 1000000.
const NONPROFITS: ReadonlyArray<readonly [id: string, name: string]> = [
  ['nonprofit_a', 'Community Bridge'],
  ['nonprofit_b', 'Harbor Aid'],
];

const STAFF: ReadonlyArray<readonly [id: string, nonprofitId: string, name: string, role: string]> = [
  ['a_caseworker_1', 'nonprofit_a', 'Maya Torres', 'case_worker'],
  ['a_manager_1', 'nonprofit_a', 'Priya Shah', 'program_manager'],
  ['a_manager_2', 'nonprofit_a', 'Daniel Okafor', 'program_manager'],
  ['a_finance_1', 'nonprofit_a', 'Lena Fischer', 'finance'],
  ['b_caseworker_1', 'nonprofit_b', 'Sam Rivera', 'case_worker'],
  ['b_manager_1', 'nonprofit_b', 'Grace Kim', 'program_manager'],
  ['b_finance_1', 'nonprofit_b', 'Omar Haddad', 'finance'],
];

const PARTICIPANTS: ReadonlyArray<readonly [id: string, nonprofitId: string, name: string]> = [
  ['a_participant_1', 'nonprofit_a', 'Ramesh Kumar'],
  ['a_participant_2', 'nonprofit_a', 'Alicia Brooks'],
  ['b_participant_1', 'nonprofit_b', 'Tom Nguyen'],
  ['b_participant_2', 'nonprofit_b', 'Fatima Noor'],
];

// committed_cents and paid_cents are not listed: they start at their column default, 0.
const FUNDS: ReadonlyArray<readonly [id: string, nonprofitId: string, name: string, allocationCents: number]> = [
  ['a_fund_1', 'nonprofit_a', 'Housing Assistance Grant', 1000000],
  ['a_fund_2', 'nonprofit_a', 'Transportation Fund', 50000],
  ['b_fund_1', 'nonprofit_b', 'Utilities Relief Fund', 800000],
];

// SQLite keeps a write-ahead log (-wal), its index (-shm) and, in rollback mode, a -journal next to
// the database. They are deleted with it, so a stale log can never be replayed into the new
// database. (SQLite also drops them next to an empty file; the reset does not depend on that.)
const SIDE_FILE_SUFFIXES = ['-wal', '-shm', '-journal'];

/** Deletes the database file at `path` and its side files. A file that does not exist is skipped. */
function removeDatabaseFiles(path: string): void {
  for (const file of [path, ...SIDE_FILE_SUFFIXES.map((suffix) => path + suffix)]) {
    rmSync(file, { force: true });
  }
}

/**
 * Deletes the database at `path` (and its side files), then creates it again with the schema and
 * the seed data. Creates the folder if it does not exist. A process that still has the old file
 * open keeps using the deleted file, so servers should be stopped before a reset.
 *
 * Either the whole database is made, or no database file is left: if anything fails after the old
 * database was deleted, the new, partly made file is deleted too and the original error is thrown.
 */
export function resetDatabase(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  removeDatabaseFiles(path);

  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  try {
    const db = createDatabase(path);
    try {
      db.transaction(() => {
        db.exec(schema);
        loadSeed(db);
      }).immediate();
    } finally {
      db.close();
    }
  } catch (error) {
    // The transaction rolled back, but the file that `createDatabase` made is still there: an empty
    // database, which the server's startup check would accept (every call would then fail with
    // UNAUTHENTICATED and hide the real cause, spec/operations.md). The connection is closed by
    // now, so the file and its side files can go.
    removeDatabaseFiles(path);
    throw error;
  }
}

function loadSeed(db: Db): void {
  const insertNonprofit = db.prepare('INSERT INTO nonprofits (id, name, created_at) VALUES (?, ?, ?)');
  for (const [id, name] of NONPROFITS) insertNonprofit.run(id, name, SEED_CREATED_AT);

  const insertStaff = db.prepare(
    'INSERT INTO staff (id, nonprofit_id, name, role, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  for (const [id, nonprofitId, name, role] of STAFF) insertStaff.run(id, nonprofitId, name, role, SEED_CREATED_AT);

  const insertParticipant = db.prepare(
    'INSERT INTO participants (id, nonprofit_id, name, created_at) VALUES (?, ?, ?, ?)',
  );
  for (const [id, nonprofitId, name] of PARTICIPANTS) {
    insertParticipant.run(id, nonprofitId, name, SEED_CREATED_AT);
  }

  const insertFund = db.prepare(
    'INSERT INTO funds (id, nonprofit_id, name, allocation_cents, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  for (const [id, nonprofitId, name, allocationCents] of FUNDS) {
    insertFund.run(id, nonprofitId, name, allocationCents, SEED_CREATED_AT);
  }
}

// True when this file is the program being run (`npm run reset`), false when it is imported
// (by a test, for example). Compares real paths so a symlinked folder does not fool it.
function isRunDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isRunDirectly()) {
  const path = resolveDbPath();
  resetDatabase(path);
  // stderr, never stdout: application code writes nothing to stdout (SYS-4).
  console.error(`Database reset at ${path}: schema created, seed data loaded.`);
}

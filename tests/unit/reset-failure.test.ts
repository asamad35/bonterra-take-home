import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseNotFoundError, openDatabase } from '../../src/db/connection.js';
import { resetDatabase } from '../../src/db/reset.js';
import { createTempDbPath } from '../helpers/database.js';

// SYS-3 (spec/requirements.md, spec/operations.md "Reset is separate from startup"): a reset that
// fails halfway must not leave a database behind. `createDatabase` makes the file before the
// schema and the seed are written; if they fail, the transaction rolls back but the empty file
// would stay, and the server's startup check would accept it (every call would then fail with
// UNAUTHENTICATED, which hides the real cause). No AC id covers a failing reset, so the tests are
// named after the requirement.
//
// The failure is injected from outside: `node:fs` is mocked so that `readFileSync` returns the SQL
// given in `injected.schemaSql` when it is asked for schema.sql, and the real file for everything
// else. src/ carries no test hook.

const injected = vi.hoisted(() => ({ schemaSql: undefined as string | undefined }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    readFileSync: (path: unknown, ...rest: unknown[]) =>
      injected.schemaSql !== undefined && String(path).endsWith('schema.sql')
        ? injected.schemaSql
        : Reflect.apply(actual.readFileSync, actual, [path, ...rest]),
  };
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  injected.schemaSql = undefined;
  while (cleanups.length > 0) cleanups.pop()?.();
});
function tempDbPath(): string {
  const temp = createTempDbPath();
  cleanups.push(temp.cleanup);
  return temp.path;
}

/** The database file and its three side files: the four files a reset deletes. */
const databaseFiles = (path: string) => [path, `${path}-wal`, `${path}-shm`, `${path}-journal`];

describe('SYS-3: a reset that fails leaves no database file behind', () => {
  it('SYS-3: control: with the real schema, the same reset succeeds and creates the database file', () => {
    const path = tempDbPath();

    resetDatabase(path);

    expect(existsSync(path)).toBe(true);
  });

  const failures: Array<[what: string, schemaSql: string]> = [
    ['the schema SQL is invalid, so creating the schema fails', 'THIS IS NOT SQL;'],
    [
      'the schema has no staff table, so loading the seed fails',
      'CREATE TABLE nonprofits (id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);',
    ],
  ];

  it.each(failures)('SYS-3: when %s, resetDatabase throws that error and none of the four files exist', (_what, schemaSql) => {
    const path = tempDbPath();
    injected.schemaSql = schemaSql;

    let thrown: unknown;
    try {
      resetDatabase(path);
    } catch (error) {
      thrown = error;
    }

    // The original error comes out (SQLite's own), not a cleanup error.
    expect(thrown).toMatchObject({ name: 'SqliteError', code: 'SQLITE_ERROR' });
    for (const file of databaseFiles(path)) {
      expect(existsSync(file), file).toBe(false);
    }
    // So the startup check refuses to start, instead of accepting an empty database.
    expect(() => openDatabase(path)).toThrow(DatabaseNotFoundError);
  });
});

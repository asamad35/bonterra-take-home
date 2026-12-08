import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyConnectionSettings,
  createDatabase,
  DatabaseNotFoundError,
  openDatabase,
  resolveDbPath,
} from '../../src/db/connection.js';
import { createTempDbPath, createTestDatabase } from '../helpers/database.js';

// src/db/connection.ts: the three settings of every connection (spec/database/00-connection-setup.md),
// opening an existing database without ever creating one, and where the database file is.
// Each test works in its own folder under the OS temp directory, never on data/community-bridge.db.

const PROJECT_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url))); // from this file, not from the code under test

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});
function tempDbPath(): string {
  const temp = createTempDbPath();
  cleanups.push(temp.cleanup);
  return temp.path;
}

describe('connection settings', () => {
  const settingsOf = (db: Database.Database) => ({
    foreignKeys: db.pragma('foreign_keys', { simple: true }),
    journalMode: db.pragma('journal_mode', { simple: true }),
    busyTimeout: db.pragma('busy_timeout', { simple: true }),
  });
  const expected = { foreignKeys: 1, journalMode: 'wal', busyTimeout: 5000 };

  it('openDatabase: foreign_keys is ON, journal_mode is WAL, busy_timeout is 5000', () => {
    const t = createTestDatabase();
    cleanups.push(t.cleanup);
    expect(settingsOf(t.db)).toEqual(expected);
  });

  it('openDatabase switches an existing database that is not in WAL mode to WAL', () => {
    const path = tempDbPath();
    const legacy = new Database(path);
    legacy.exec('CREATE TABLE t (x)');
    expect(legacy.pragma('journal_mode', { simple: true })).toBe('delete');
    legacy.close();

    const db = openDatabase(path);
    try {
      expect(settingsOf(db)).toEqual(expected);
    } finally {
      db.close();
    }
  });

  it('createDatabase: a new file gets the same three settings', () => {
    const db = createDatabase(tempDbPath());
    try {
      expect(settingsOf(db)).toEqual(expected);
    } finally {
      db.close();
    }
  });

  it('applyConnectionSettings turns each setting on for a connection that has it off (not only on by default)', () => {
    const db = new Database(tempDbPath());
    try {
      db.pragma('foreign_keys = OFF');
      db.pragma('busy_timeout = 1');
      db.pragma('journal_mode = DELETE');
      expect(settingsOf(db)).toEqual({ foreignKeys: 0, journalMode: 'delete', busyTimeout: 1 });
      applyConnectionSettings(db);
      expect(settingsOf(db)).toEqual(expected);
    } finally {
      db.close();
    }
  });

  // foreign_keys and busy_timeout have these values by default in better-sqlite3, so reading the
  // values back cannot show that a connection ran the statements. The statements are what the spec
  // requires ("Settings, run on every connection"), so check that each connection runs them.
  it('every connection that openDatabase and createDatabase make runs PRAGMA foreign_keys = ON, journal_mode = WAL and busy_timeout = 5000', () => {
    const t = createTestDatabase();
    cleanups.push(t.cleanup);
    const pragma = vi.spyOn(Database.prototype, 'pragma');
    try {
      openDatabase(t.path).close();
      const opened = pragma.mock.calls.map(([statement]) => statement);
      pragma.mockClear();
      createDatabase(tempDbPath()).close();
      const created = pragma.mock.calls.map(([statement]) => statement);

      for (const statements of [opened, created]) {
        expect(statements).toEqual(expect.arrayContaining(['foreign_keys = ON', 'journal_mode = WAL', 'busy_timeout = 5000']));
      }
    } finally {
      pragma.mockRestore();
    }
  });
});

describe('openDatabase never creates a file (spec/operations.md, "Startup with no database")', () => {
  it('a missing file in an existing folder: throws DatabaseNotFoundError and creates nothing, not even a -wal or -shm file', () => {
    const path = tempDbPath();
    const folder = resolve(path, '..');
    expect(() => openDatabase(path)).toThrow(DatabaseNotFoundError);
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  it('a missing folder: throws DatabaseNotFoundError and does not create the folder', () => {
    const outer = mkdtempSync(join(tmpdir(), 'community-bridge-'));
    cleanups.push(() => rmSync(outer, { recursive: true, force: true }));
    const path = join(outer, 'no-such-folder', 'test.db');
    expect(() => openDatabase(path)).toThrow(DatabaseNotFoundError);
    expect(readdirSync(outer)).toEqual([]);
  });

  // Only a missing file is "not found". Anything else that stops the open is a different problem,
  // and the startup check must not answer it with "run reset first".
  it.each([
    ['a file that is not a database', (path: string) => writeFileSync(path, 'this is not a SQLite database file, but it is longer than the 16 bytes of a header')],
    ['a folder', (path: string) => mkdirSync(path)],
  ])('%s is not reported as missing: the SQLite error comes through', (_what, make) => {
    const path = tempDbPath();
    make(path);
    let thrown: unknown;
    try {
      openDatabase(path);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Database.SqliteError);
    expect(thrown).not.toBeInstanceOf(DatabaseNotFoundError);
  });

  it('control: an existing database is opened with its data', () => {
    const t = createTestDatabase();
    cleanups.push(t.cleanup);
    t.db.prepare("UPDATE funds SET name = 'Renamed' WHERE id = 'a_fund_2'").run();
    const second = openDatabase(t.path);
    try {
      expect(second.prepare("SELECT name FROM funds WHERE id = 'a_fund_2'").get()).toEqual({ name: 'Renamed' });
      expect(second.prepare('SELECT COUNT(*) AS n FROM staff').get()).toEqual({ n: 7 });
    } finally {
      second.close();
    }
  });
});

describe('the message for a missing database (spec/operations.md)', () => {
  it('for the default file it is the spec text, word for word', () => {
    const message = new DatabaseNotFoundError(resolveDbPath({})).message;
    expect(message).toBe(
      'Database not found at data/community-bridge.db\n' +
        'Run "npm run reset" first to create the schema and seed data.',
    );
  });

  it('for a file outside the project it shows the full path', () => {
    const path = join(tmpdir(), 'somewhere', 'test.db');
    expect(new DatabaseNotFoundError(path).message).toBe(
      `Database not found at ${path}\nRun "npm run reset" first to create the schema and seed data.`,
    );
  });
});

describe('resolveDbPath (spec/operations.md, "Storage")', () => {
  const defaultPath = join(PROJECT_ROOT, 'data', 'community-bridge.db');

  it('without DB_PATH it is data/community-bridge.db under the project root', () => {
    expect(resolveDbPath({})).toBe(defaultPath);
  });

  it('the default does not depend on the working directory the process was started in', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'community-bridge-'));
    cleanups.push(() => rmSync(elsewhere, { recursive: true, force: true }));
    const original = process.cwd();
    process.chdir(elsewhere);
    try {
      // The module is loaded again while the working directory is elsewhere, as when a server is started there.
      vi.resetModules();
      const loadedElsewhere = await import('../../src/db/connection.js');
      expect(loadedElsewhere.resolveDbPath({})).toBe(defaultPath);
    } finally {
      process.chdir(original);
    }
  });

  it('DB_PATH overrides it', () => {
    expect(resolveDbPath({ DB_PATH: '/tmp/some/other.db' })).toBe('/tmp/some/other.db');
  });

  it('a relative DB_PATH is relative to the working directory', () => {
    expect(resolveDbPath({ DB_PATH: 'here/other.db' })).toBe(resolve('here/other.db'));
  });

  it.each(['', '   '])('a blank DB_PATH (%j) means it is not set', (blank) => {
    expect(resolveDbPath({ DB_PATH: blank })).toBe(defaultPath);
  });
});

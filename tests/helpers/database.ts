import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type Db } from '../../src/db/connection.js';
import { resetDatabase } from '../../src/db/reset.js';

// Shared test helpers for every task. Each call works on its own database file in its own folder
// under the OS temp directory, so test files can run in parallel and no test ever touches
// data/community-bridge.db.
//
//   let t: TestDatabase;
//   beforeEach(() => { t = createTestDatabase(); });
//   afterEach(() => t.cleanup());
//   // t.db is an open connection; t.path is the file, for a second connection or a DB_PATH.

/** A database path inside a fresh folder of its own. The file does not exist yet. */
export interface TempDbPath {
  /** Absolute path of the (not yet existing) database file. */
  readonly path: string;
  /**
   * Deletes the folder and everything in it (the database, its -wal and -shm files, anything else).
   * Safe to call more than once. Close connections first.
   */
  cleanup(): void;
}

/** A path for a database that a test creates itself, or one that must not exist (a missing database). */
export function createTempDbPath(): TempDbPath {
  const folder = mkdtempSync(join(tmpdir(), 'community-bridge-'));
  return {
    path: join(folder, 'test.db'),
    cleanup: () => rmSync(folder, { recursive: true, force: true }),
  };
}

/** A database in its starting state, with an open connection. */
export interface TestDatabase extends TempDbPath {
  /** Open connection to `path`, made by `openDatabase`, so it has the three connection settings. */
  readonly db: Db;
}

/**
 * A fresh database made by the real reset (schema and seed data, no requests), with an open
 * connection. `cleanup()` closes the connection and deletes the folder.
 */
export function createTestDatabase(): TestDatabase {
  const temp = createTempDbPath();
  try {
    resetDatabase(temp.path);
    const db = openDatabase(temp.path);
    return {
      path: temp.path,
      db,
      cleanup() {
        if (db.open) db.close();
        temp.cleanup();
      },
    };
  } catch (error) {
    temp.cleanup();
    throw error;
  }
}

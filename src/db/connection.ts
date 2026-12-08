import { existsSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Every database connection in the project is made here, so every connection gets the settings
// of spec/database/00-connection-setup.md. Nothing else constructs a `Database`.

/** An open database connection. */
export type Db = Database.Database;

// src/db/connection.ts -> the project root is two folders up. The default file is found from the
// project root, never from the working directory, so every server process finds the same file
// wherever it is started (spec/operations.md, "Storage").
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DB_PATH = resolve(PROJECT_ROOT, 'data', 'community-bridge.db');

const BUSY_TIMEOUT_MS = 5000;

/**
 * The database file: `DB_PATH` when it is set and not blank (a relative value is relative to the
 * working directory, as for any path given in an environment variable), otherwise
 * `data/community-bridge.db` under the project root. Always absolute.
 */
export function resolveDbPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DB_PATH;
  return override === undefined || override.trim() === '' ? DEFAULT_DB_PATH : resolve(override);
}

/**
 * The three settings that every connection runs (spec/database/00-connection-setup.md).
 * Exported so a test can check that they are applied, not only that they are on by default.
 */
export function applyConnectionSettings(db: Db): void {
  // First, so that the journal-mode switch below also waits for a lock instead of failing at once.
  // (better-sqlite3 already defaults to 5000 ms; the spec lists the setting, so it is stated here.)
  db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
}

/**
 * Thrown by `openDatabase` when the database file does not exist. Its message is the text that
 * spec/operations.md ("Startup with no database") says the server prints to stderr.
 */
export class DatabaseNotFoundError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(
      `Database not found at ${displayPath(resolve(path))}\n` +
        'Run "npm run reset" first to create the schema and seed data.',
    );
    this.name = 'DatabaseNotFoundError';
    this.path = path;
  }
}

// A path inside the project is shown relative to the project root (as in the spec's example,
// `data/community-bridge.db`); any other path is shown in full.
function displayPath(absolutePath: string): string {
  const fromRoot = relative(PROJECT_ROOT, absolutePath);
  const outside = fromRoot === '' || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot);
  return outside ? absolutePath : fromRoot;
}

/**
 * Opens the existing database at `path` with the connection settings. Never creates a file:
 * a missing file throws `DatabaseNotFoundError` and leaves nothing behind.
 */
export function openDatabase(path: string): Db {
  let db: Db;
  try {
    // fileMustExist: SQLite is told not to create the file, so there is no gap between a check and the open.
    db = new Database(path, { fileMustExist: true });
  } catch (error) {
    if (!existsSync(path)) throw new DatabaseNotFoundError(path);
    throw error;
  }
  return withSettings(db);
}

/**
 * Creates a new database file at `path` and opens it with the connection settings.
 * For `npm run reset` only: it is the one place a database file is created.
 */
export function createDatabase(path: string): Db {
  return withSettings(new Database(path));
}

/**
 * The startup check for the server: opens the existing database, or, when the file is missing,
 * writes the two-line message to stderr and exits with code 1. Never creates a file.
 * The server calls this once, before it starts listening: `openDatabaseOrExit(resolveDbPath())`.
 */
export function openDatabaseOrExit(path: string): Db {
  try {
    return openDatabase(path);
  } catch (error) {
    if (!(error instanceof DatabaseNotFoundError)) throw error;
    try {
      // Synchronous write to stderr (fd 2): nothing can be lost by exiting right after it.
      writeSync(2, `${error.message}\n`);
    } finally {
      process.exit(1);
    }
  }
}

function withSettings(db: Db): Db {
  try {
    applyConnectionSettings(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

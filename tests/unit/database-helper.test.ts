import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createTempDbPath, createTestDatabase } from '../helpers/database.js';

// tests/helpers/database.ts is shared by every later task, so what it promises is tested here.

const PROJECT_DATA_FOLDER = join(resolve(fileURLToPath(new URL('../../', import.meta.url))), 'data');

describe('test helper: createTestDatabase', () => {
  it('gives an open connection to a database in its starting state (schema and seed data, no requests)', () => {
    const t = createTestDatabase();
    try {
      expect(t.db.open).toBe(true);
      expect(t.db.prepare('SELECT COUNT(*) AS n FROM staff').get()).toEqual({ n: 7 });
      expect(t.db.prepare('SELECT COUNT(*) AS n FROM requests').get()).toEqual({ n: 0 });
      expect(existsSync(t.path)).toBe(true);
    } finally {
      t.cleanup();
    }
  });

  it('puts every database in its own folder under the OS temp directory, never in the data folder of the project', () => {
    const first = createTestDatabase();
    const second = createTestDatabase();
    try {
      expect(first.path).not.toBe(second.path);
      for (const { path } of [first, second]) {
        expect(path.startsWith(tmpdir())).toBe(true);
        expect(path.startsWith(PROJECT_DATA_FOLDER)).toBe(false);
      }
      expect(dirname(first.path)).not.toBe(dirname(second.path));
    } finally {
      first.cleanup();
      second.cleanup();
    }
  });

  it('databases do not share data', () => {
    const first = createTestDatabase();
    const second = createTestDatabase();
    try {
      first.db.prepare("UPDATE funds SET name = 'Changed' WHERE id = 'a_fund_1'").run();
      expect(second.db.prepare("SELECT name FROM funds WHERE id = 'a_fund_1'").get()).toEqual({
        name: 'Housing Assistance Grant',
      });
    } finally {
      first.cleanup();
      second.cleanup();
    }
  });

  it('cleanup closes the connection and deletes the folder with the database and its side files; calling it twice is safe', () => {
    const t = createTestDatabase();
    t.db.prepare("UPDATE funds SET name = 'Changed' WHERE id = 'a_fund_1'").run(); // leaves a -wal file while open
    const folder = dirname(t.path);
    expect(readdirSync(folder).length).toBeGreaterThan(1);

    t.cleanup();

    expect(t.db.open).toBe(false);
    expect(existsSync(folder)).toBe(false);
    expect(() => t.cleanup()).not.toThrow();
  });
});

describe('test helper: createTempDbPath', () => {
  it('gives a path in an existing, empty folder of its own: the database file does not exist yet', () => {
    const temp = createTempDbPath();
    try {
      expect(existsSync(temp.path)).toBe(false);
      expect(readdirSync(dirname(temp.path))).toEqual([]);
      expect(temp.path.startsWith(tmpdir())).toBe(true);
    } finally {
      temp.cleanup();
    }
    expect(existsSync(dirname(temp.path))).toBe(false);
    expect(() => temp.cleanup()).not.toThrow();
  });
});

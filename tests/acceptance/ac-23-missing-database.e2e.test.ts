import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '../../src/db/reset.js';
import {
  MANAGER_1,
  PROJECT_ROOT,
  SERVER_ARGS,
  SERVER_COMMAND,
  TEARDOWN_TIMEOUT_MS,
  freshTempPath,
  serverEnv,
  stopServersAndCleanUp,
} from '../helpers/t6-mcp.js';

// AC-23 · Reset is repeatable and separate (SYS-3), row 3, with the real server:
//   When  The database file is deleted and the server started.
//   Then  The server exits with a non-zero code and the "run reset first" message (spec/operations.md,
//         "Startup with no database"). No database file is created.
// The server is started with the launch command of the contract (npx tsx src/mcp/server.ts, from the
// project root), with DB_PATH pointing at the deleted file. Its stdin is closed at once, so a server
// that wrongly starts anyway cannot hang the test. (Rows 1 and 2 are T1's.)

afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);

describe('AC-23: startup with the database file deleted (row 3)', { timeout: 120_000 }, () => {
  it('AC-23 row 3: with the database file deleted, the real server exits non-zero with the "run reset first" message and creates no file', () => {
    const { path } = freshTempPath();
    const folder = dirname(path);
    resetDatabase(path);
    expect(existsSync(path)).toBe(true);
    rmSync(path);
    expect(readdirSync(folder)).toEqual([]); // deleted, and no -wal or -shm file left behind

    const result = spawnSync(SERVER_COMMAND, [...SERVER_ARGS], {
      cwd: PROJECT_ROOT,
      env: serverEnv(path, MANAGER_1),
      encoding: 'utf8',
      input: '',
      timeout: 60_000,
    });

    expect(result.error, String(result.error)).toBeUndefined();
    expect(result.signal, `stderr: ${result.stderr}`).toBeNull();
    expect(typeof result.status).toBe('number');
    expect(result.status, `stderr: ${result.stderr}`).not.toBe(0);
    expect(result.stderr).toContain(`Database not found at ${path}`);
    expect(result.stderr).toContain('Run "npm run reset" first to create the schema and seed data.');
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });
});

// Child process for the AC-23 test (not a test itself: vitest collects only *.test.ts and *.spec.ts).
//
// It does what the server does at startup, and nothing else: open the existing database, or print
// the "run reset first" message to stderr and exit non-zero. The database file comes from DB_PATH.
// T5 puts the same call at the start of src/mcp/server.ts; T6 tests the real server start.
import { openDatabaseOrExit, resolveDbPath } from '../../src/db/connection.js';

const db = openDatabaseOrExit(resolveDbPath());
db.close();

// Test-only server entry (not a test: vitest collects only *.test.ts and *.spec.ts).
//
// The real createServer (middleware, wrapper, logging) and the real startup check, with the stub
// tools of tests/helpers/t5-stub-tools.ts in place of the registry's. Started like the real server:
// `npx tsx tests/fixtures/t5-stub-server.ts`, with STAFF_ID and DB_PATH in the environment.
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { openDatabaseOrExit, resolveDbPath } from '../../src/db/connection.js';
import { createServer } from '../../src/mcp/server.js';
import { stubTools } from '../helpers/t5-stub-tools.js';

const db = openDatabaseOrExit(resolveDbPath());
const server = createServer({ db, tools: stubTools, staffId: process.env.STAFF_ID });
await server.connect(new StdioServerTransport());

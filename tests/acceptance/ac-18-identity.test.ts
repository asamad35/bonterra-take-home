import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { REAL_SERVER, STUB_SERVER, TOOL_NAMES, connect, expectError, type McpSession } from '../helpers/t5-mcp.js';

// AC-18 · Missing or unknown identity (AUTH-1, AUTH-2, REQ-3, SYS-5), spec/acceptance.md:
//
//   STAFF_ID                 Listing tools              Any tool call
//   not set                  the 9 tools are returned   401 UNAUTHENTICATED
//   "" or "   "              the 9 tools are returned   401 UNAUTHENTICATED
//   "nobody"                 the 9 tools are returned   401 UNAUTHENTICATED
//   "A_MANAGER_1" (case)     the 9 tools are returned   401 UNAUTHENTICATED
//   " a_manager_1 "          the 9 tools are returned   works as a_manager_1
//
//   The tool list is exactly the 9 tools in tools/00-common.md. There is no tool that edits a request.
//
// Through MCP: each case starts its own server process with that STAFF_ID.

let t: TestDatabase;
const sessions: McpSession[] = [];

beforeEach(() => {
  t = createTestDatabase();
});
afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  t.cleanup();
});

async function start(entry: string, staffId: string | undefined): Promise<McpSession> {
  const session = await connect(entry, t.path, staffId);
  sessions.push(session);
  return session;
}

const sorted = (names: readonly string[]) => [...names].sort();

describe('AC-18: missing or unknown identity', { timeout: 60_000 }, () => {
  it.each([
    ['not set', undefined],
    ['empty', ''],
    ['blank', '   '],
    ['unknown ("nobody")', 'nobody'],
    ['in the wrong letter case ("A_MANAGER_1")', 'A_MANAGER_1'],
  ])('STAFF_ID %s: the 9 tools are listed and every tool call answers 401 UNAUTHENTICATED', async (_case, staffId) => {
    const server = await start(REAL_SERVER, staffId);

    expect(sorted(await server.toolNames())).toEqual(sorted(TOOL_NAMES));
    for (const name of TOOL_NAMES) {
      expectError(await server.call(name, {}), 401, 'UNAUTHENTICATED');
    }
  });

  it('STAFF_ID " a_manager_1 ": the 9 tools are listed and every call runs as a_manager_1', async () => {
    const server = await start(REAL_SERVER, ' a_manager_1 ');

    expect(sorted(await server.toolNames())).toEqual(sorted(TOOL_NAMES));
    for (const name of TOOL_NAMES) {
      const result = await server.call(name, {});
      expect(result.structuredContent?.code).not.toBe('UNAUTHENTICATED');
    }
    // The role is a_manager_1's: a program manager may not create a request.
    expectError(await server.call('create_request', {}), 403, 'FORBIDDEN');

    // With stub tools (tool logic is T3's and T4's), the tool sees exactly a_manager_1.
    const stub = await start(STUB_SERVER, ' a_manager_1 ');
    const result = await stub.call('list_funds', {});
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent?.caller).toEqual({
      staff_id: 'a_manager_1',
      role: 'program_manager',
      nonprofit_id: 'nonprofit_a',
    });
  });
});

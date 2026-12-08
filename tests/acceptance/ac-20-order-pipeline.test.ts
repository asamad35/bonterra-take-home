import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import {
  REAL_SERVER,
  STUB_SERVER,
  connect,
  expectError,
  rawSession,
  type McpSession,
  type ToolResult,
} from '../helpers/t5-mcp.js';
import { STUB } from '../helpers/t5-stub-tools.js';

// AC-20 · Order of checks (SYS-8, ROLE-5), spec/acceptance.md:
//
//   Caller           Call                                  Two things are wrong   Expected
//   no identity      approve_request {}                    identity and input     401 UNAUTHENTICATED
//   a_caseworker_1   approve_request {}                    role and input         403 FORBIDDEN
//   a_manager_1      approve_request {}                    input only             400 VALIDATION_ERROR
//   a_manager_1      approve_request with an unknown id    record only            404 NOT_FOUND
//
// approve_request's input schema and logic are written in T4; until then the registry's stub accepts
// {}. So rows 1 to 3 run against the stub server, whose approve_request has the input table of
// spec/tools/04-approve-request.md (request_id required), and rows 1 and 2 also against the real
// server. Row 4 needs the tool's record check: stub tools here, the real server in T6.
//
// Also (orchestrator ruling): a tools/call with no `arguments` is validated as {}. Only a missing
// `arguments` counts as {}: `arguments: null` is invalid input, 400 VALIDATION_ERROR (INPUT-3).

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

describe('AC-20: order of checks', { timeout: 60_000 }, () => {
  it('rows 1 to 3 (approve_request with its input table): the first failing check answers', async () => {
    const [anonymous, caseWorker, manager] = await Promise.all([
      start(STUB_SERVER, undefined),
      start(STUB_SERVER, 'a_caseworker_1'),
      start(STUB_SERVER, 'a_manager_1'),
    ]);
    expectError(await anonymous.call('approve_request', {}), 401, 'UNAUTHENTICATED');
    expectError(await caseWorker.call('approve_request', {}), 403, 'FORBIDDEN');
    expectError(await manager.call('approve_request', {}), 400, 'VALIDATION_ERROR');
  });

  it('rows 1 and 2 against the real server', async () => {
    const [anonymous, caseWorker] = await Promise.all([
      start(REAL_SERVER, undefined),
      start(REAL_SERVER, 'a_caseworker_1'),
    ]);
    expectError(await anonymous.call('approve_request', {}), 401, 'UNAUTHENTICATED');
    expectError(await caseWorker.call('approve_request', {}), 403, 'FORBIDDEN');
  });

  it('row 4 (stub tools): with identity, role and input correct, the tool answers 404 NOT_FOUND', async () => {
    const manager = await start(STUB_SERVER, 'a_manager_1');
    expectError(await manager.call('approve_request', { request_id: STUB.unknownRequestId }), 404, 'NOT_FOUND');
  });

  it('a tools/call with no arguments is validated as {}', async () => {
    const manager = await start(STUB_SERVER, 'a_manager_1');

    // A list tool whose inputs are all optional works without `arguments`, and receives {}.
    const list = await manager.call('list_funds');
    expect(list.isError).toBeFalsy();
    expect(list.structuredContent?.input).toEqual({});

    // A tool with a required field still answers 400 on the missing field.
    expectError(await manager.call('approve_request'), 400, 'VALIDATION_ERROR');
  });

  it('a tools/call with arguments: null answers 400 VALIDATION_ERROR (real server)', async () => {
    // Raw JSON-RPC, so `"arguments": null` reaches the server exactly as written.
    const session = await rawSession(REAL_SERVER, t.path, 'a_manager_1', LATEST_PROTOCOL_VERSION, [
      { method: 'tools/call', params: { name: 'list_funds', arguments: null } },
    ]);
    expectError(session.responses.get(2)?.result as ToolResult, 400, 'VALIDATION_ERROR');
  });
});

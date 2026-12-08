import { LATEST_PROTOCOL_VERSION, parseJSONRPCMessage } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { REAL_SERVER, STUB_SERVER, logLines, rawSession, type RawSession } from '../helpers/t5-mcp.js';
import { STUB } from '../helpers/t5-stub-tools.js';

// AC-24 · Logs stay out of the protocol (SYS-4), spec/acceptance.md:
//   When: a full session runs (list tools, several successful and failing calls).
//   Then: every line on stdout is a valid MCP protocol message. Each tool call produced one log
//         line on stderr.
//
// The sessions speak JSON-RPC over the server's stdin and stdout directly, with no MCP client in
// between, so stdout is checked exactly as the server wrote it. A log line is
// `<time>  <staff id or (unknown)>  <tool>  <OK or status code>` (spec/operations.md → Logs).
// Successful calls need tool logic (T3, T4): the stub server provides them; the real server is
// checked too, for its own startup and its pipeline answers.

let t: TestDatabase;

beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => {
  t.cleanup();
});

const list = { method: 'tools/list' };
const call = (name: string, args?: Record<string, unknown>) => ({
  method: 'tools/call',
  params: args === undefined ? { name } : { name, arguments: args },
});

const CREATE_INPUT = {
  participant_id: 'a_participant_1',
  fund_id: 'a_fund_1',
  amount: '300.00',
  purpose: 'Rent for March',
  idempotency_key: '7d1e0c3a-5b2f-4e6d-9a8b-1c2d3e4f5a6b',
};

/** Every stdout line is one valid JSON-RPC message, and every request got exactly one response. */
function expectProtocolOnly(session: RawSession, requestCount: number): void {
  expect(session.exitCode).toBe(0);
  expect(session.stdoutLines.length).toBeGreaterThan(0);
  const responseIds: unknown[] = [];
  for (const line of session.stdoutLines) {
    const message = parseJSONRPCMessage(JSON.parse(line)) as Record<string, unknown>;
    if ('id' in message) responseIds.push(message.id);
  }
  const expectedIds = Array.from({ length: requestCount + 1 }, (_, index) => index + 1); // + initialize
  expect([...responseIds].sort((a, b) => Number(a) - Number(b))).toEqual(expectedIds);
}

const outcomes = (stderr: string) =>
  logLines(stderr)
    .map(({ staff, tool, outcome }) => `${staff} ${tool} ${outcome}`)
    .sort();

describe('AC-24: logs stay out of the protocol', { timeout: 60_000 }, () => {
  it('stub tools, a_manager_1: successful and failing calls; stdout is protocol only, one log line per call', async () => {
    const requests = [
      list,
      call('list_funds', {}),
      call('list_participants'),
      call('approve_request', { request_id: 'stub_request_1' }),
      call('approve_request', {}),
      call('create_request', CREATE_INPUT),
      call('approve_request', { request_id: STUB.unknownRequestId }),
      call('approve_request', { request_id: STUB.crashRequestId }),
      call('no_such_tool', {}),
      list,
    ];
    const session = await rawSession(STUB_SERVER, t.path, 'a_manager_1', LATEST_PROTOCOL_VERSION, requests);

    expectProtocolOnly(session, requests.length);
    expect(outcomes(session.stderr)).toEqual(
      [
        'a_manager_1 list_funds OK',
        'a_manager_1 list_participants OK',
        'a_manager_1 approve_request OK',
        'a_manager_1 approve_request 400 VALIDATION_ERROR',
        'a_manager_1 create_request 403 FORBIDDEN',
        'a_manager_1 approve_request 404 NOT_FOUND',
        'a_manager_1 approve_request 500 INTERNAL_ERROR',
        'a_manager_1 no_such_tool 400 VALIDATION_ERROR',
      ].sort(),
    );
    // The internal failure is logged in full on stderr (SYS-7), and only there.
    expect(session.stderr).toContain(STUB.internalDetail);
    expect(session.stdoutLines.join('\n')).not.toContain(STUB.internalDetail);
  });

  it('stub tools, a_caseworker_1: the purpose a tool receives is never logged', async () => {
    const purpose = 'Rent for March, marker 5f1c9e7a';
    const requests = [
      call('create_request', { ...CREATE_INPUT, purpose }),
      call('create_request', { ...CREATE_INPUT, purpose, idempotency_key: STUB.reusedIdempotencyKey }),
    ];
    const session = await rawSession(STUB_SERVER, t.path, 'a_caseworker_1', LATEST_PROTOCOL_VERSION, requests);

    expectProtocolOnly(session, requests.length);
    expect(outcomes(session.stderr)).toEqual(
      ['a_caseworker_1 create_request OK', 'a_caseworker_1 create_request 409 IDEMPOTENCY_CONFLICT'].sort(),
    );
    expect(session.stderr).not.toContain('marker 5f1c9e7a');
  });

  it('real server, STAFF_ID not set: tools are listed, each call is logged as (unknown) 401', async () => {
    const requests = [list, call('list_funds', {}), call('approve_request', {})];
    const session = await rawSession(REAL_SERVER, t.path, undefined, LATEST_PROTOCOL_VERSION, requests);

    expectProtocolOnly(session, requests.length);
    expect(outcomes(session.stderr)).toEqual(
      ['(unknown) list_funds 401 UNAUTHENTICATED', '(unknown) approve_request 401 UNAUTHENTICATED'].sort(),
    );
  });

  it('real server, a_manager_1: stdout is protocol only, one log line per call', async () => {
    const requests = [list, call('list_funds', {}), call('create_request', {}), call('approve_request', { x: 1 }), list];
    const session = await rawSession(REAL_SERVER, t.path, 'a_manager_1', LATEST_PROTOCOL_VERSION, requests);

    expectProtocolOnly(session, requests.length);
    const lines = logLines(session.stderr);
    expect(lines.map(({ staff, tool }) => `${staff} ${tool}`).sort()).toEqual(
      ['a_manager_1 list_funds', 'a_manager_1 create_request', 'a_manager_1 approve_request'].sort(),
    );
    // The pipeline's answers (list_funds' outcome depends on T3's logic).
    expect(outcomes(session.stderr)).toEqual(
      expect.arrayContaining(['a_manager_1 create_request 403 FORBIDDEN', 'a_manager_1 approve_request 400 VALIDATION_ERROR']),
    );
  });
});

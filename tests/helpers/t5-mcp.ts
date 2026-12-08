import { spawn } from 'node:child_process';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { expect } from 'vitest';

// Helpers for the T5 tests: a server process started the way an MCP client starts it
// (`npx tsx <entry>` in the project root, STAFF_ID and DB_PATH in the environment), driven through
// MCP. Each test passes the path of its own database (tests/helpers/database.ts).

export const PROJECT_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

/** The real server (`npm start`), with the registry's 9 tools. */
export const REAL_SERVER = 'src/mcp/server.ts';
/** The real server code with the stub tools of tests/helpers/t5-stub-tools.ts. */
export const STUB_SERVER = 'tests/fixtures/t5-stub-server.ts';

/** The tool index of spec/tools/00-common.md. */
export const TOOL_NAMES = [
  'list_participants',
  'list_funds',
  'create_request',
  'approve_request',
  'reject_request',
  'record_payment',
  'get_request',
  'list_requests',
  'get_funding_summary',
] as const;

/** spec/requirements.md → Error codes. */
export const STATUS_OF_CODE: Record<string, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INSUFFICIENT_FUNDS: 422,
  AMOUNT_EXCEEDS_ALLOCATION: 422,
  INTERNAL_ERROR: 500,
};

/** The server's environment. `staffId` undefined means STAFF_ID is not set at all. */
export function serverEnv(dbPath: string, staffId: string | undefined): Record<string, string> {
  const base = getDefaultEnvironment();
  const env: Record<string, string> = {
    ...base,
    // The Node that runs the tests comes first, so npx, tsx and better-sqlite3 run on the same one.
    PATH: `${dirname(process.execPath)}${delimiter}${base.PATH ?? ''}`,
    DB_PATH: dbPath,
  };
  if (staffId !== undefined) {
    env.STAFF_ID = staffId;
  }
  return env;
}

export interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

export interface McpSession {
  readonly client: Client;
  /** `tools/call`; `args` undefined sends no `arguments` at all. */
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
  toolNames(): Promise<string[]>;
  /** Everything the server has written to stderr so far. */
  stderr(): string;
  close(): Promise<void>;
}

/** Starts `entry` as an MCP client does (StdioClientTransport) and connects to it. */
export async function connect(entry: string, dbPath: string, staffId: string | undefined): Promise<McpSession> {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['tsx', entry],
    cwd: PROJECT_ROOT,
    env: serverEnv(dbPath, staffId),
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const client = new Client({ name: 't5-tests', version: '1.0.0' });
  await client.connect(transport);
  return {
    client,
    call: async (name, args) =>
      (await client.callTool(args === undefined ? { name } : { name, arguments: args })) as ToolResult,
    toolNames: async () => (await client.listTools()).tools.map((tool) => tool.name),
    stderr: () => stderr,
    close: () => client.close(),
  };
}

/**
 * Checks that `result` is an error in the one shape (spec/tools/00-common.md → Errors): marked as an
 * error, structured `status`, `code` and `message`, `status` matching `code`, and the text content
 * carrying the same body. Returns the body.
 */
export function errorBody(result: ToolResult): { status: number; code: string; message: string } {
  expect(result.isError).toBe(true);
  const body = result.structuredContent as { status: number; code: string; message: string };
  expect(body).toBeDefined();
  expect(typeof body.status).toBe('number');
  expect(typeof body.code).toBe('string');
  expect(typeof body.message).toBe('string');
  expect(body.message.length).toBeGreaterThan(0);
  expect(body.status).toBe(STATUS_OF_CODE[body.code]);
  expect(result.content).toHaveLength(1);
  expect(JSON.parse(result.content[0]?.text ?? 'null')).toEqual(body);
  return body;
}

/** Checks that `result` is an error with this status and code. */
export function expectError(result: ToolResult, status: number, code: string): void {
  const body = errorBody(result);
  expect({ status: body.status, code: body.code }).toEqual({ status, code });
}

// ---------------------------------------------------------------------------------------------
// Raw stdio: JSON-RPC written to the server's stdin and its stdout read line by line, with no MCP
// client in between, to see exactly what the server writes (AC-24).

export interface RawSession {
  /** Every line the server wrote to stdout, as written. */
  stdoutLines: string[];
  stderr: string;
  /** The response to each request, by id. */
  responses: Map<number, Record<string, unknown>>;
  exitCode: number | null;
}

/**
 * Starts `entry`, runs the MCP handshake (`initialize`, then `notifications/initialized`), sends
 * `requests` (ids 2, 3, ... in order), waits for every response, then closes stdin and waits for
 * the process to exit, so that all of its output has arrived.
 */
export async function rawSession(
  entry: string,
  dbPath: string,
  staffId: string | undefined,
  protocolVersion: string,
  requests: Array<{ method: string; params?: Record<string, unknown> }>,
): Promise<RawSession> {
  const child = spawn('npx', ['tsx', entry], {
    cwd: PROJECT_ROOT,
    env: serverEnv(dbPath, staffId),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exited = new Promise<number | null>((resolveExit) => child.once('close', (code) => resolveExit(code)));

  let stdout = '';
  let stderr = '';
  const responses = new Map<number, Record<string, unknown>>();
  let onResponse: () => void = () => {};
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    for (const line of stdout.split('\n').slice(0, -1)) {
      try {
        const message = JSON.parse(line) as Record<string, unknown>;
        if (typeof message.id === 'number' && !responses.has(message.id)) {
          responses.set(message.id, message);
        }
      } catch {
        // Not JSON: kept in stdout and reported by the test.
      }
    }
    onResponse();
  });
  const waitFor = (ids: number[]) =>
    new Promise<void>((resolveWait) => {
      onResponse = () => {
        if (ids.every((id) => responses.has(id))) resolveWait();
      };
      onResponse();
    });
  const send = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  try {
    send({
      id: 1,
      method: 'initialize',
      params: { protocolVersion, capabilities: {}, clientInfo: { name: 't5-raw', version: '1.0.0' } },
    });
    await waitFor([1]);
    send({ method: 'notifications/initialized' });
    const ids = requests.map((request, index) => {
      const id = index + 2;
      send({ id, ...request });
      return id;
    });
    await waitFor(ids);
    child.stdin.end();
    const exitCode = await exited;
    const lines = stdout.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return { stdoutLines: lines, stderr, responses, exitCode };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
}

/** One log line per tool call (spec/operations.md → Logs): time, staff id, tool name, outcome. */
export const LOG_LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) {2}(\S+) +(\S+) +(OK|\d{3} [A-Z_]+)$/;

/** The log lines in `stderr`, as `{ staff, tool, outcome }`. Other stderr lines are skipped. */
export function logLines(stderr: string): Array<{ staff: string; tool: string; outcome: string }> {
  return stderr.split('\n').flatMap((line) => {
    const match = LOG_LINE.exec(line);
    return match === null ? [] : [{ staff: match[2] ?? '', tool: match[3] ?? '', outcome: match[4] ?? '' }];
  });
}

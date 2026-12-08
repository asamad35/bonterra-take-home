import { randomUUID } from 'node:crypto';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, type CallToolResult, type Tool } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { expect } from 'vitest';
import * as z from 'zod/v4';
import type { Db } from '../../src/db/connection.js';
import { createTempDbPath, createTestDatabase, type TempDbPath, type TestDatabase } from './database.js';

// T6 helpers: end-to-end tests against the real server process, through an MCP client over stdio.
//
// One client connection = one server process = one staff member (spec/sdk-notes.md, "Client").
// Every server is started with the launch command of the interface contract:
//   npx tsx src/mcp/server.ts   cwd = project root, env = getDefaultEnvironment() + STAFF_ID + DB_PATH
// Outputs are checked against the Output tables of spec/tools/*.md, written out here from the spec
// (not imported from src/), and every error against the one error shape of spec/tools/00-common.md.
//
//   afterEach(stopServersAndCleanUp, TEARDOWN_TIMEOUT_MS);
//   const { db, path } = freshDatabase();
//   const manager = await startServer({ dbPath: path, staffId: 'a_manager_1' });
//   const { request } = await manager.ok('get_request', { request_id });
//   await manager.fail('approve_request', { request_id }, { status: 409, code: 'INVALID_STATE' });

export const PROJECT_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
export const SERVER_COMMAND = 'npx';
export const SERVER_ARGS: readonly string[] = ['tsx', 'src/mcp/server.ts'];

export const TEARDOWN_TIMEOUT_MS = 60_000;
/** How long a server may take to exit after its connection is closed (the transport escalates to SIGTERM, then SIGKILL). */
const EXIT_TIMEOUT_MS = 15_000;

/** Seed staff used by these tests (spec/database/02-staff.md). */
export const CASE_WORKER = 'a_caseworker_1';
export const MANAGER_1 = 'a_manager_1';
export const MANAGER_2 = 'a_manager_2';
export const FINANCE = 'a_finance_1';

/**
 * The environment of a server process: getDefaultEnvironment() plus DB_PATH, plus STAFF_ID when it is
 * given (omitted means "not set"). The Node that runs the tests is put first on PATH, so npx, tsx
 * and the server run on it: better-sqlite3 is a native module built for that Node.
 */
export function serverEnv(dbPath: string, staffId?: string): Record<string, string> {
  const env = getDefaultEnvironment();
  env.PATH = `${dirname(process.execPath)}${delimiter}${env.PATH ?? ''}`;
  env.DB_PATH = dbPath;
  if (staffId !== undefined) env.STAFF_ID = staffId;
  return env;
}

// ---------------------------------------------------------------------------------------------
// Output tables of spec/tools/*.md and the shared objects of spec/tools/00-common.md
// ---------------------------------------------------------------------------------------------

/** ISO 8601, UTC, millisecond precision, for example 2026-12-08T10:00:00.000Z. */
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
/** Money out: a decimal USD string with exactly two decimals, for example "300.10". */
const dollars = z.string().regex(/^(0|[1-9]\d*)\.\d{2}$/);

/** Request object: the 15 fields of spec/tools/00-common.md. */
const requestObject = z.strictObject({
  id: z.string().min(1),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'PAID']),
  participant_id: z.string(),
  participant_name: z.string(),
  fund_id: z.string(),
  fund_name: z.string(),
  purpose: z.string(),
  amount: dollars,
  created_by: z.string(),
  created_at: timestamp,
  decided_by: z.string().nullable(),
  decided_at: timestamp.nullable(),
  paid_by: z.string().nullable(),
  paid_at: timestamp.nullable(),
  rejection_reason: z.string().nullable(),
});

/** Fund summary object: spec/tools/00-common.md. */
const fundSummary = z.strictObject({
  id: z.string(),
  name: z.string(),
  allocation: dollars,
  committed: dollars,
  paid: dollars,
  available: dollars,
});

const idAndName = z.strictObject({ id: z.string(), name: z.string() });

/** The "Output" table of each tool file, spec/tools/01 to 09. Lists hold at most 20 records. */
export const OUTPUT = {
  list_participants: z.strictObject({ participants: z.array(idAndName).max(20), has_more: z.boolean() }),
  list_funds: z.strictObject({ funds: z.array(idAndName).max(20), has_more: z.boolean() }),
  create_request: z.strictObject({ request: requestObject, created: z.boolean() }),
  approve_request: z.strictObject({ request: requestObject, fund: fundSummary }),
  reject_request: z.strictObject({ request: requestObject }),
  record_payment: z.strictObject({ request: requestObject, fund: fundSummary }),
  get_request: z.strictObject({ request: requestObject }),
  list_requests: z.strictObject({ requests: z.array(requestObject).max(20), has_more: z.boolean() }),
  get_funding_summary: z.strictObject({ fund: fundSummary }),
};

export type ToolName = keyof typeof OUTPUT;
export type ToolOutput<N extends ToolName> = z.output<(typeof OUTPUT)[N]>;
export type RequestObject = z.output<typeof requestObject>;
export type FundSummary = z.output<typeof fundSummary>;

/** spec/requirements.md → Error codes: each code and its status. */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INSUFFICIENT_FUNDS: 422,
  AMOUNT_EXCEEDS_ALLOCATION: 422,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** The one error shape (spec/tools/00-common.md → Errors): status, code, message, optional details. */
const errorBody = z.strictObject({
  status: z.number().int(),
  code: z.enum(Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]]),
  message: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ErrorBody = z.output<typeof errorBody>;

/**
 * A successful call: not marked as an error, and `structuredContent` matches the tool's Output table.
 * (The client has already checked it against the output schema the server advertises; see `call`.)
 */
export function expectOk<N extends ToolName>(name: N, result: CallToolResult, label: string): ToolOutput<N> {
  expect(
    result.isError === true,
    `${label}: expected success, got ${JSON.stringify(result.structuredContent ?? result.content)}`,
  ).toBe(false);
  const parsed = (OUTPUT[name] as z.ZodType).safeParse(result.structuredContent);
  if (!parsed.success) {
    throw new Error(
      `${label}: output does not match the Output table of ${name}: ${parsed.error.message}\n` +
        JSON.stringify(result.structuredContent),
    );
  }
  return parsed.data as ToolOutput<N>;
}

/**
 * A failed call: marked as an error, in the one error shape, with the expected status and code and a
 * status that matches the code. Never checks the message text.
 */
export function expectError(
  result: CallToolResult,
  expected: { status: number; code: ErrorCode },
  label: string,
): ErrorBody {
  expect(
    result.isError,
    `${label}: expected an error result, got ${JSON.stringify(result.structuredContent ?? result.content)}`,
  ).toBe(true);
  const parsed = errorBody.safeParse(result.structuredContent);
  if (!parsed.success) {
    throw new Error(
      `${label}: the error is not in the one error shape: ${parsed.error.message}\n` +
        JSON.stringify(result.structuredContent ?? result.content),
    );
  }
  const body = parsed.data;
  expect({ status: body.status, code: body.code }, `${label}: ${JSON.stringify(body)}`).toEqual(expected);
  expect(body.status, `${label}: status matches code`).toBe(ERROR_STATUS[body.code]);
  return body;
}

// ---------------------------------------------------------------------------------------------
// Server processes
// ---------------------------------------------------------------------------------------------

export interface McpSession {
  /** STAFF_ID given to the process; undefined means not set. */
  readonly staffId: string | undefined;
  /** Process id of the launched command (npx). */
  readonly pid: number;
  readonly client: Client;
  /** The tools the server listed at connect. */
  readonly tools: readonly Tool[];
  /** Raw `tools/call`. A result whose structured output does not match the advertised output schema throws. */
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  /** A call that must succeed; returns its output, checked against the tool's Output table. */
  ok<N extends ToolName>(name: N, args?: Record<string, unknown>): Promise<ToolOutput<N>>;
  /** A call that must fail with this status and code; returns the error body. */
  fail(name: string, args: Record<string, unknown>, expected: { status: number; code: ErrorCode }): Promise<ErrorBody>;
  /** Everything the server process has written to stderr so far. */
  stderr(): string;
  /** Stops the server: closes the connection, then waits until the process has exited and closed its pipes. */
  close(): Promise<void>;
}

/** How to stop every server that was started and not stopped yet, including servers still starting. */
const runningServers = new Set<() => Promise<void>>();
const cleanups: Array<() => void> = [];

/**
 * Starts one real server process for one staff member and connects an MCP client to it.
 * Tools are listed right away, and every later call passes the listed definition, so the client
 * checks each structured result against the output schema the server advertises.
 */
export async function startServer(options: { dbPath: string; staffId?: string }): Promise<McpSession> {
  const who = options.staffId === undefined ? 'STAFF_ID not set' : options.staffId;
  const transport = new StdioClientTransport({
    command: SERVER_COMMAND,
    args: [...SERVER_ARGS],
    cwd: PROJECT_ROOT,
    env: serverEnv(options.dbPath, options.staffId),
    stderr: 'pipe',
  });

  // Read stderr as it comes (a full pipe would block the server) and keep it for failure messages.
  let stderrText = '';
  transport.stderr?.on('data', (chunk: Buffer | string) => {
    stderrText += chunk.toString();
  });

  // Set before connect: the client keeps it, and the transport calls it once the process has
  // exited and every process holding its stdout (npx, tsx, the server) has closed it.
  let markClosed: () => void = () => {};
  const processClosed = new Promise<void>((resolveClosed) => {
    markClosed = resolveClosed;
  });
  transport.onclose = () => markClosed();

  const client = new Client({ name: 't6-acceptance-tests', version: '1.0.0' });

  // Registered before connect, so a teardown that runs while this server is still starting (for
  // example because another server of the same Promise.all failed) stops it too. Safe to call more
  // than once: a call with no process running only closes the client.
  let stopRequested = false;
  const stop = async (): Promise<void> => {
    stopRequested = true;
    runningServers.delete(stop);
    const runningPid = transport.pid; // null when no process is running (not started, or closed)
    await client.close();
    if (runningPid !== null) {
      await withTimeout(
        processClosed,
        EXIT_TIMEOUT_MS,
        `The server (${who}, pid ${runningPid}) did not exit after its connection was closed.\n` +
          `--- server stderr ---\n${stderrText}`,
      );
    }
  };
  runningServers.add(stop);

  let tools: Tool[];
  try {
    await client.connect(transport);
    tools = (await client.listTools()).tools;
  } catch (error) {
    await stop().catch(() => {});
    throw new Error(
      `The server (${who}) did not start: ${error instanceof Error ? error.message : String(error)}\n` +
        `--- server stderr ---\n${stderrText}`,
    );
  }
  if (stopRequested) {
    // Teardown ran while this server was starting: make sure its process is gone, then give up.
    await stop();
    throw new Error(`The server (${who}) was stopped while it was starting`);
  }
  const pid = transport.pid;
  if (pid === null) {
    await stop();
    throw new Error(`The server (${who}) has no process id after connect`);
  }
  const listed = new Map(tools.map((tool) => [tool.name, tool]));

  const session: McpSession = {
    staffId: options.staffId,
    pid,
    client,
    tools,
    call(name, args = {}) {
      const toolDefinition = listed.get(name);
      return client.callTool(
        { name, arguments: args },
        toolDefinition === undefined ? undefined : { toolDefinition },
      );
    },
    async ok(name, args = {}) {
      return expectOk(name, await session.call(name, args), `${name} by ${who}`);
    },
    async fail(name, args, expected) {
      return expectError(await session.call(name, args), expected, `${name} by ${who}`);
    },
    stderr: () => stderrText,
    close: stop,
  };
  return session;
}

/** True while a process with this id exists. */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------
// Databases and teardown
// ---------------------------------------------------------------------------------------------

/** A fresh database made by the real reset (T1's helper), deleted by `stopServersAndCleanUp`. */
export function freshDatabase(): TestDatabase {
  const database = createTestDatabase();
  cleanups.push(() => database.cleanup());
  return database;
}

/** A path in a fresh folder where no database exists yet, deleted by `stopServersAndCleanUp`. */
export function freshTempPath(): TempDbPath {
  const temp = createTempDbPath();
  cleanups.push(() => temp.cleanup());
  return temp;
}

/** For `afterEach`: stops every server still running, then deletes the test databases. */
export async function stopServersAndCleanUp(): Promise<void> {
  const results = await Promise.allSettled([...runningServers].map((stop) => stop()));
  while (cleanups.length > 0) cleanups.pop()?.();
  const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((failure) => failure.reason),
      'A server process did not stop after its connection was closed',
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Checks on the database itself
// ---------------------------------------------------------------------------------------------

interface FundCheckRow {
  id: string;
  allocation_cents: number;
  committed_cents: number;
  paid_cents: number;
  approved_sum_cents: number;
  paid_sum_cents: number;
  committed_type: string;
  paid_type: string;
}

/**
 * FUND-7 (AC-07: "also run at the end of every other scenario that touches a fund"), read straight
 * from the database: for every fund, `committed` is the sum of its APPROVED requests and `paid` the
 * sum of its PAID requests. Also: every amount is stored as an integer (cents) and no fund has a
 * negative available balance (FUND-1).
 */
export function expectFundTotalsMatchRequests(db: Db): void {
  const funds = db
    .prepare(
      `SELECT f.id, f.allocation_cents, f.committed_cents, f.paid_cents,
              typeof(f.committed_cents) AS committed_type, typeof(f.paid_cents) AS paid_type,
              (SELECT COALESCE(SUM(r.amount_cents), 0) FROM requests r
                WHERE r.fund_id = f.id AND r.status = 'APPROVED') AS approved_sum_cents,
              (SELECT COALESCE(SUM(r.amount_cents), 0) FROM requests r
                WHERE r.fund_id = f.id AND r.status = 'PAID') AS paid_sum_cents
         FROM funds f
        ORDER BY f.id`,
    )
    .all() as FundCheckRow[];
  expect(funds.map((fund) => fund.id)).toEqual(['a_fund_1', 'a_fund_2', 'b_fund_1']);
  for (const fund of funds) {
    expect(
      { fund: fund.id, committed_cents: fund.committed_cents, paid_cents: fund.paid_cents },
      `FUND-7: totals of ${fund.id} equal the sums of its APPROVED and PAID requests`,
    ).toEqual({ fund: fund.id, committed_cents: fund.approved_sum_cents, paid_cents: fund.paid_sum_cents });
    expect([fund.committed_type, fund.paid_type], `${fund.id}: totals stored as integer cents`).toEqual([
      'integer',
      'integer',
    ]);
    expect(
      fund.allocation_cents - fund.committed_cents - fund.paid_cents,
      `${fund.id}: available is never negative`,
    ).toBeGreaterThanOrEqual(0);
  }
  const amountTypes = db.prepare('SELECT DISTINCT typeof(amount_cents) AS type FROM requests').all() as Array<{
    type: string;
  }>;
  for (const { type } of amountTypes) expect(type, 'request amounts stored as integer cents').toBe('integer');
}

/** Every row of the two tables a write can change; equal snapshots mean nothing changed. */
export function snapshot(db: Db): { requests: unknown[]; funds: unknown[] } {
  return {
    requests: db.prepare('SELECT * FROM requests ORDER BY id').all(),
    funds: db.prepare('SELECT * FROM funds ORDER BY id').all(),
  };
}

// ---------------------------------------------------------------------------------------------
// Inputs and display
// ---------------------------------------------------------------------------------------------

/** A valid `create_request` input (spec/tools/03-create-request.md) with a new idempotency key. */
export function createInput(
  overrides: Partial<Record<'participant_id' | 'fund_id' | 'amount' | 'purpose' | 'idempotency_key', string>> = {},
): Record<string, string> {
  return {
    participant_id: 'a_participant_1',
    fund_id: 'a_fund_1',
    amount: '300.00',
    purpose: 'Rent for March',
    idempotency_key: randomUUID(),
    ...overrides,
  };
}

/** Fund totals as acceptance.md writes them: `committed / paid / available`. */
export function totals(fund: FundSummary): string {
  return `${fund.committed} / ${fund.paid} / ${fund.available}`;
}

/** A fund's summary through MCP. */
export async function fundSummaryOf(session: McpSession, fundId: string): Promise<FundSummary> {
  return (await session.ok('get_funding_summary', { fund_id: fundId })).fund;
}

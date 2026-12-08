import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import type { ErrorBody } from './core/errors.js';
import type { FundSummary, RequestObject } from './core/format.js';
import { formatCents, toCents } from './core/money.js';
import { resolveDbPath } from './db/connection.js';
import { resetDatabase } from './db/reset.js';

// `npm run demo`: a reproducible demonstration of the server, driven by a real MCP client.
//
// It resets the database it uses (DB_PATH, or data/community-bridge.db), starts one server process
// per staff member (STAFF_ID in the environment is the caller), walks through the full flow (look
// up, create, approve, pay, reject) and the failure cases, and ends by comparing every fund's totals
// with the sums of its requests. Exit code 0 only if every check passed and every client was closed.
//
// This file is a client program: its report goes to stdout, and the server never loads it.
// The server's own logs go to stderr (they are captured here and shown only if the demo fails).

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NEVER_USED_ID = '00000000-0000-4000-8000-000000000000';

// ---- tool outputs, as the client reads them ----------------------------------------------------

interface CreateOut { request: RequestObject; created: boolean }
interface RequestOut { request: RequestObject }
interface DecisionOut { request: RequestObject; fund: FundSummary }
interface FundOut { fund: FundSummary }
interface NamedList { participants?: Array<{ id: string; name: string }>; funds?: Array<{ id: string; name: string }> }
interface RequestList { requests: RequestObject[]; has_more: boolean }

// ---- printing and checking ---------------------------------------------------------------------

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};
const heading = (text: string): void => out(`\n== ${text} ==`);
const step = (text: string): void => out(`\n${text}`);
const short = (id: string): string => id.slice(0, 8);

let passed = 0;
const failures: string[] = [];

function record(ok: boolean, label: string): void {
  if (ok) passed += 1;
  else failures.push(label);
}

/** An extra assertion about what was just seen. */
function check(label: string, ok: boolean): void {
  out(`     check: ${label}: ${ok ? 'yes' : 'NO'}`);
  record(ok, label);
}

const fundText = (fund: FundSummary): string =>
  `${fund.id}: committed ${fund.committed}, paid ${fund.paid}, available ${fund.available} (allocation ${fund.allocation})`;
const detailsText = (details: Record<string, unknown> | undefined): string =>
  details === undefined ? '' : `  [details: ${Object.entries(details).map(([key, value]) => `${key} ${String(value)}`).join(', ')}]`;
const createdText = (data: CreateOut): string =>
  `${data.request.status}  created: ${data.created}  request ${short(data.request.id)}: ${data.request.amount} for ${data.request.participant_name} from ${data.request.fund_name}`;
const rejectedText = (data: RequestOut): string =>
  `${data.request.status} by ${data.request.decided_by}, reason "${data.request.rejection_reason ?? 'none'}"`;
const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ---- talking to the servers --------------------------------------------------------------------

interface Staff {
  readonly id: string;
  readonly client: Client;
  /** The last lines this server wrote to stderr. Shown only if the demo fails. */
  readonly stderrTail: string[];
}

/** Starts a server process for one staff member, as an MCP client's configuration would. */
async function start(id: string, dbPath: string, started: Staff[]): Promise<Staff> {
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['tsx', 'src/mcp/server.ts'],
    cwd: PROJECT_ROOT,
    env: { ...getDefaultEnvironment(), STAFF_ID: id, DB_PATH: dbPath },
    stderr: 'pipe',
  });
  const staff: Staff = { id, client: new Client({ name: 'community-bridge-demo', version: '1.0.0' }), stderrTail: [] };
  started.push(staff);
  transport.stderr?.on('data', (chunk: unknown) => {
    staff.stderrTail.push(...String(chunk).split('\n').filter((line) => line !== ''));
    staff.stderrTail.splice(0, Math.max(0, staff.stderrTail.length - 20));
  });
  await staff.client.connect(transport);
  return staff;
}

type CallResult = Awaited<ReturnType<Client['callTool']>>;

/** The structured result of a call: the output, or the one error shape. */
function bodyOf(result: CallResult): any {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const block = result.content.find((item) => item.type === 'text');
  const text = block !== undefined && block.type === 'text' ? block.text : '';
  try {
    return JSON.parse(text);
  } catch {
    return { status: 0, code: 'NOT_STRUCTURED', message: text };
  }
}

async function invoke(who: Staff, tool: string, args: Record<string, unknown>): Promise<{ failed: boolean; body: any }> {
  const result = await who.client.callTool({ name: tool, arguments: args });
  return { failed: result.isError === true, body: bodyOf(result) };
}

/** A call that must work. Prints the call and its result. Anything else stops the demo. */
async function succeeds<T>(
  who: Staff,
  tool: string,
  args: Record<string, unknown>,
  what: string,
  show: (data: T) => string,
): Promise<T> {
  out(`   ${who.id}  ${tool}  ${what}`);
  const { failed, body } = await invoke(who, tool, args);
  if (failed) {
    out(`     -> ${body.status} ${body.code}: ${body.message}`);
    throw new Error(`${who.id} ${tool} was refused with ${body.code}, but it should have worked`);
  }
  out(`     -> OK  ${show(body as T)}`);
  passed += 1;
  return body as T;
}

/** A call that must be refused with this status and code. Prints the call and the answer. */
async function refused(
  who: Staff,
  tool: string,
  args: Record<string, unknown>,
  what: string,
  status: number,
  code: string,
): Promise<ErrorBody> {
  out(`   ${who.id}  ${tool}  ${what}`);
  const { failed, body } = await invoke(who, tool, args);
  const matches = failed && body.status === status && body.code === code;
  out(
    failed
      ? `     -> ${body.status} ${body.code}: ${body.message}${detailsText(body.details)}`
      : '     -> OK, but this call should have been refused',
  );
  if (!matches) out(`     !! expected ${status} ${code}`);
  record(matches, `${who.id} ${tool}: expected ${status} ${code}`);
  return body as ErrorBody;
}

/** A read that is not printed: used for the final comparison. */
async function query<T>(who: Staff, tool: string, args: Record<string, unknown>): Promise<T> {
  const { failed, body } = await invoke(who, tool, args);
  if (failed) throw new Error(`${who.id} ${tool} failed with ${body.code}`);
  return body as T;
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Expected ${what}, but there was none`);
  return value;
}

// ---- the demonstration -------------------------------------------------------------------------

async function demonstrate(started: Staff[], dbPath: string): Promise<void> {
  out(`Resetting the database at ${dbPath} before the demo: everything in it is deleted ("npm run reset" does the same).`);
  resetDatabase(dbPath);

  out('Starting one server process per staff member (npx tsx src/mcp/server.ts, STAFF_ID set in its environment):');
  const caseWorker = await start('a_caseworker_1', dbPath, started);
  const manager = await start('a_manager_1', dbPath, started);
  const finance = await start('a_finance_1', dbPath, started);
  const otherCaseWorker = await start('b_caseworker_1', dbPath, started);
  out(`  ${started.map((staff) => staff.id).join(', ')} (a_ is nonprofit A "Community Bridge", b_ is nonprofit B "Harbor Aid")`);

  const { tools } = await caseWorker.client.listTools();
  out(`Tools offered (${tools.length}): ${tools.map((tool) => tool.name).join(', ')}`);
  check('the server offers exactly 9 tools', tools.length === 9);

  heading('The flow: look up, create, approve, pay, summary, reject');

  step('1. Look up the participant and the fund (case worker)');
  const people = await succeeds<NamedList>(caseWorker, 'list_participants', { name: 'ram' }, 'name contains "ram"', (data) =>
    (data.participants ?? []).map((item) => `${item.id} (${item.name})`).join(', '),
  );
  const housing = await succeeds<NamedList>(caseWorker, 'list_funds', { name: 'housing' }, 'name contains "housing"', (data) =>
    (data.funds ?? []).map((item) => `${item.id} (${item.name})`).join(', '),
  );
  const participant = must(people.participants?.[0], 'a participant whose name contains "ram"');
  const fund = must(housing.funds?.[0], 'a fund whose name contains "housing"');

  step('2. Create a request, then send the identical call again (same idempotency key)');
  const rent = {
    participant_id: participant.id,
    fund_id: fund.id,
    amount: '300',
    purpose: 'Rent for March',
    idempotency_key: 'demo-rent-march-1',
  };
  const created = await succeeds<CreateOut>(caseWorker, 'create_request', rent, 'amount "300", key demo-rent-march-1', createdText);
  const retried = await succeeds<CreateOut>(caseWorker, 'create_request', rent, 'the identical call again', createdText);
  check(
    'the retry returned the same request and created nothing',
    created.created && !retried.created && retried.request.id === created.request.id,
  );
  await succeeds<FundOut>(caseWorker, 'get_funding_summary', { fund_id: fund.id }, `${fund.id} (nothing is reserved yet)`, (data) => fundText(data.fund));

  const rentId = created.request.id;
  step('3. Approve (program manager)');
  await succeeds<DecisionOut>(manager, 'approve_request', { request_id: rentId }, `request ${short(rentId)}`, (data) =>
    `${data.request.status} by ${data.request.decided_by}; ${fundText(data.fund)}`,
  );

  step('4. Record the payment (finance)');
  await succeeds<DecisionOut>(finance, 'record_payment', { request_id: rentId }, `request ${short(rentId)}`, (data) =>
    `${data.request.status} by ${data.request.paid_by}; ${fundText(data.fund)}`,
  );

  step('5. Funding summary (finance)');
  const summary = await succeeds<FundOut>(finance, 'get_funding_summary', { fund_id: fund.id }, fund.id, (data) => fundText(data.fund));
  check(
    'committed 0.00, paid 300.00, available 9700.00, as in the specification',
    summary.fund.committed === '0.00' && summary.fund.paid === '300.00' && summary.fund.available === '9700.00',
  );

  step('6. Create a request and reject it with a reason (program manager); a rejection moves no money');
  const reason = "Outside this fund's purpose";
  const deposit = await succeeds<CreateOut>(
    caseWorker,
    'create_request',
    { participant_id: 'a_participant_2', fund_id: fund.id, amount: '150.00', purpose: 'Deposit for a new flat', idempotency_key: 'demo-deposit-1' },
    'amount "150.00", Deposit for a new flat',
    createdText,
  );
  const depositId = deposit.request.id;
  const rejected = await succeeds<RequestOut>(manager, 'reject_request', { request_id: depositId, reason }, `request ${short(depositId)}, reason "${reason}"`, rejectedText);
  check(
    'the request is REJECTED, decided by a_manager_1, with the reason',
    rejected.request.status === 'REJECTED' && rejected.request.decided_by === 'a_manager_1' && rejected.request.rejection_reason === reason,
  );
  const reread = await succeeds<RequestOut>(manager, 'get_request', { request_id: depositId }, `request ${short(depositId)}`, rejectedText);
  check('get_request returns the same reason', reread.request.status === 'REJECTED' && reread.request.rejection_reason === reason);
  const afterReject = await succeeds<FundOut>(finance, 'get_funding_summary', { fund_id: fund.id }, `${fund.id} (nothing reserved, nothing paid out)`, (data) => fundText(data.fund));
  check('the fund totals are the same as before the request was created', JSON.stringify(afterReject.fund) === JSON.stringify(summary.fund));

  heading('Failure cases: each one is refused and changes no money');

  step('Setup: two requests of $400.00 on a_fund_2, which has an allocation of $500.00');
  const bus = await succeeds<CreateOut>(
    caseWorker,
    'create_request',
    { participant_id: 'a_participant_2', fund_id: 'a_fund_2', amount: '400.00', purpose: 'Bus passes for March', idempotency_key: 'demo-bus-passes-1' },
    'amount "400.00", Bus passes for March',
    createdText,
  );
  const car = await succeeds<CreateOut>(
    caseWorker,
    'create_request',
    { participant_id: 'a_participant_1', fund_id: 'a_fund_2', amount: '400.00', purpose: 'Car repair to get to work', idempotency_key: 'demo-car-repair-1' },
    'amount "400.00", Car repair to get to work',
    createdText,
  );

  step('7. Wrong role: the case worker tries to approve');
  await refused(caseWorker, 'approve_request', { request_id: bus.request.id }, `request ${short(bus.request.id)}`, 403, 'FORBIDDEN');

  step("8. Another nonprofit's request: a manager of nonprofit A tries to approve one of nonprofit B");
  const theirs = await succeeds<CreateOut>(
    otherCaseWorker,
    'create_request',
    { participant_id: 'b_participant_1', fund_id: 'b_fund_1', amount: '250.00', purpose: 'Utility bill', idempotency_key: 'demo-utility-bill-b1' },
    'amount "250.00", Utility bill (nonprofit B)',
    createdText,
  );
  const notYours = await refused(manager, 'approve_request', { request_id: theirs.request.id }, `request ${short(theirs.request.id)} of nonprofit B`, 404, 'NOT_FOUND');
  const noSuchId = await refused(manager, 'approve_request', { request_id: NEVER_USED_ID }, 'an id that does not exist', 404, 'NOT_FOUND');
  check('the answer is the same as for an id that does not exist', JSON.stringify(notYours) === JSON.stringify(noSuchId));
  const theirsNow = await succeeds<RequestOut>(otherCaseWorker, 'get_request', { request_id: theirs.request.id }, `request ${short(theirs.request.id)}, read by its own nonprofit`, (data) => data.request.status);
  check('the request of nonprofit B is still PENDING', theirsNow.request.status === 'PENDING');

  step('9. A second payment of the same request');
  const second = await refused(finance, 'record_payment', { request_id: rentId }, `request ${short(rentId)} again`, 409, 'INVALID_STATE');
  check('the error reports the current status, PAID', second.details?.current_status === 'PAID');
  const afterSecond = await succeeds<FundOut>(finance, 'get_funding_summary', { fund_id: fund.id }, `${fund.id} (the money moved once)`, (data) => fundText(data.fund));
  check('paid is still 300.00', afterSecond.fund.paid === '300.00' && afterSecond.fund.committed === '0.00');

  step('10. Two requests of $400.00 on a fund with $500.00: the second approval fails');
  await succeeds<DecisionOut>(manager, 'approve_request', { request_id: bus.request.id }, `request ${short(bus.request.id)}`, (data) =>
    `${data.request.status}; ${fundText(data.fund)}`,
  );
  const tooMuch = await refused(manager, 'approve_request', { request_id: car.request.id }, `request ${short(car.request.id)}`, 422, 'INSUFFICIENT_FUNDS');
  check('the error says: requested 400.00, available 100.00', tooMuch.details?.requested === '400.00' && tooMuch.details?.available === '100.00');
  const carNow = await succeeds<RequestOut>(manager, 'get_request', { request_id: car.request.id }, `request ${short(car.request.id)}`, (data) => data.request.status);
  check('the second request is still PENDING', carNow.request.status === 'PENDING');
  out('   (Two managers approving at the same moment, from two server processes, is tested by AC-05, 20 rounds.)');

  step('11. A request larger than the whole fund');
  const tooBig = await refused(
    caseWorker,
    'create_request',
    { participant_id: 'a_participant_1', fund_id: 'a_fund_2', amount: '800.00', purpose: 'Bus passes for a year', idempotency_key: 'demo-too-big-1' },
    'amount "800.00" on a_fund_2 (allocation 500.00)',
    422,
    'AMOUNT_EXCEEDS_ALLOCATION',
  );
  check('the error states the allocation, 500.00', tooBig.details?.allocation === '500.00');

  heading('The fund totals against the sums of the requests');
  out('   Each fund is read with get_funding_summary and its requests with list_requests (whole cents, no rounding).');
  out('   committed must equal the sum of the APPROVED requests, paid the sum of the PAID requests.');
  const rows: Array<{ viewer: Staff; fundId: string }> = [
    { viewer: finance, fundId: 'a_fund_1' },
    { viewer: finance, fundId: 'a_fund_2' },
    { viewer: otherCaseWorker, fundId: 'b_fund_1' },
  ];
  out('');
  for (const { viewer, fundId } of rows) {
    const { fund: totals } = await query<FundOut>(viewer, 'get_funding_summary', { fund_id: fundId });
    const requests: RequestObject[] = [];
    for (let offset = 0; ; offset += 20) {
      const page = await query<RequestList>(viewer, 'list_requests', { fund_id: fundId, offset });
      requests.push(...page.requests);
      if (!page.has_more) break;
    }
    const sumOf = (status: string): number =>
      requests.filter((request) => request.status === status).reduce((sum, request) => sum + toCents(request.amount), 0);
    const approved = sumOf('APPROVED');
    const paid = sumOf('PAID');
    const committedOk = toCents(totals.committed) === approved;
    const paidOk = toCents(totals.paid) === paid;
    const availableOk = toCents(totals.allocation) - toCents(totals.committed) - toCents(totals.paid) === toCents(totals.available);
    const label = `${totals.id} ${totals.name}`.padEnd(40);
    const count = `${requests.length} ${requests.length === 1 ? 'request ' : 'requests'}`;
    out(
      `   ${label} ${count}   committed ${totals.committed} vs ${formatCents(approved)}   paid ${totals.paid} vs ${formatCents(paid)}   ${committedOk && paidOk && availableOk ? 'MATCH' : 'MISMATCH'}`,
    );
    record(committedOk, `${totals.id}: committed equals the sum of its APPROVED requests`);
    record(paidOk, `${totals.id}: paid equals the sum of its PAID requests`);
    record(availableOk, `${totals.id}: available equals allocation - committed - paid`);
  }
}

async function main(): Promise<void> {
  const started: Staff[] = [];
  let crashed = false;
  const notClosed: string[] = [];
  try {
    await demonstrate(started, resolveDbPath());
  } catch (error) {
    crashed = true;
    console.error(`\nThe demo stopped: ${describeError(error)}`);
    for (const staff of started) {
      for (const line of staff.stderrTail) console.error(`  [server ${staff.id}] ${line}`);
    }
  } finally {
    // Every client is closed, which stops its server process. The results are checked below.
    const closed = await Promise.allSettled(started.map((staff) => staff.client.close()));
    closed.forEach((result, index) => {
      if (result.status === 'rejected') notClosed.push(`${started[index]?.id ?? 'a staff member'}: ${describeError(result.reason)}`);
    });
  }

  if (started.length > 0) {
    if (notClosed.length === 0) {
      out(`\nClosed ${started.length} client connection(s); the server processes have stopped.`);
    } else {
      out(`\nClosing ${notClosed.length} of ${started.length} client connection(s) failed; its server process may still be running:`);
      for (const failure of notClosed) {
        out(`  - ${failure}`);
        failures.push(`closing the connection of ${failure}`);
      }
    }
  }
  const total = passed + failures.length;
  if (crashed) {
    out('Result: the demo did not finish.');
  } else if (failures.length === 0) {
    out(`Result: all ${total} checks passed.`);
    out('The database now holds the demo data. Run "npm run reset" to start clean again.');
  } else {
    out(`Result: ${failures.length} of ${total} checks FAILED:`);
    for (const failure of failures) out(`  - ${failure}`);
  }
  process.exitCode = crashed || failures.length > 0 ? 1 : 0;
  // Safety net: if a server process were still holding a pipe, do not hang here.
  setTimeout(() => process.exit(process.exitCode), 3000).unref();
}

await main();

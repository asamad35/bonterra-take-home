# Community Bridge MCP server

A headless [MCP](https://modelcontextprotocol.io) server for emergency assistance funding. Case workers, program managers and finance staff reach it through an AI assistant or any MCP client. There is no UI. It works like a small ledger with three guarantees:

1. **Money is never overspent.** Approving a request reserves its full amount from the fund in one atomic step.
2. **No action has its financial effect twice.** A repeated create returns the first request. A repeated approve or payment is refused.
3. **Staff act only within their role and their own nonprofit.** Who is calling is fixed by `STAFF_ID` when the server starts, never by tool arguments.

The specification in `spec/` is the source of truth (`spec/plan.md` is the task plan). The code was written from it by AI agents, task by task, and checked by tests and by reviewers (see [AI workflow](#ai-workflow)).

```
 Case worker             Program manager               Finance
 create_request  ---->   approve_request /    ---->    record_payment
   (PENDING)             reject_request                   (PAID)
                      (APPROVED / REJECTED)
```

| Tool | Who can call | Changes data |
|------|--------------|:------------:|
| `list_participants`, `list_funds`, `get_request`, `list_requests`, `get_funding_summary` | all three roles | no |
| `create_request` | case worker | yes |
| `approve_request`, `reject_request` | program manager | yes |
| `record_payment` | finance (simulated payment, always the full amount, once) | yes |

Amounts go in and come out as dollar strings (`"300.00"`). Inside the server they are whole cents.

## Prerequisites

- **Node.js 22.12 or newer, below 23** (`engines` in `package.json`). Built and tested with Node 22.20.0 and npm 11.7.0 on macOS. The checks in `spec/sdk-notes.md` ran on Linux. Windows is untested.
- **Python 3 and make.** npm runs a `node-gyp` step when it installs `better-sqlite3`. A prebuilt binary for macOS, Linux and Windows ships inside the package, so normally nothing is compiled, but node-gyp still looks for Python 3 and make. If they are missing, run `npm install --ignore-scripts`: the step is skipped and the prebuilt binary is used (checked on macOS: the database library, `tsx` and `vitest` all load).

## The five commands

| # | Command | What it does |
|---|---------|--------------|
| 1 | `npm install` | Installs the pinned dependencies. Run once. |
| 2 | `npm run reset` | Deletes the database, recreates the schema, loads the seed data. Prints one line on stderr. |
| 3 | `npm test` | Runs all automated tests. Every test uses its own temporary database. |
| 4 | `npm run demo` | Resets the database, then runs the end-to-end demonstration through MCP (see below). Add `--silent` to hide npm's own banner lines. |
| 5 | `npm start` | Starts the MCP server on stdio. An MCP client runs this from its configuration. |

First run: `npm install`, `npm run reset`, `npm test`, `npm run demo`. There is no build step.

## Try it in the MCP Inspector

The [MCP Inspector](https://github.com/modelcontextprotocol/inspector) is a browser UI for calling the tools by hand. [`inspector.json`](inspector.json) gives it four people to act as: `case_worker`, `program_manager` and `finance` in nonprofit A, and `other_nonprofit`, a manager in nonprofit B.

From the project folder, with Node 22:

```bash
npm install
npm run reset
npx @modelcontextprotocol/inspector@2.18.0 --config inspector.json
```

The Inspector opens in your browser. For each step below: in **Servers**, switch on the person (one at a time, so switch the previous one off first); in **Tools**, pick the tool, turn on **Edit as JSON**, paste the payload and click **Execute Tool**.

1. `case_worker` → `create_request`. The request comes back `PENDING`; copy `request.id` from **Results**. It is the `<id>` in the later steps.
   ```json
   {"participant_id": "a_participant_1", "fund_id": "a_fund_1", "amount": "100.00", "purpose": "Rent support", "idempotency_key": "readme-demo-1"}
   ```
2. `program_manager` → `approve_request` with `{"request_id": "<id>"}` → `APPROVED`.
3. `finance` → `record_payment` with `{"request_id": "<id>"}` → `PAID`.
4. `finance` → `get_funding_summary` with `{"fund_id": "a_fund_1"}` → allocation `10000.00`, paid `100.00`, available `9900.00`.
5. `finance` → `record_payment` again with `{"request_id": "<id>"}` → "Tool Call Failed": refused with 409 `INVALID_STATE`, a request is paid only once.
6. `other_nonprofit` → `get_request` with `{"request_id": "<id>"}` → "Tool Call Failed": refused with 404 `NOT_FOUND`, nonprofit B cannot see nonprofit A's requests.

The Inspector shows every refusal as "Tool Call Failed … -32602", because it checks error answers against the tool's success format. The server's real answer is in the **Protocol** panel on the right: expand the latest `tools/call`. The ⚠ "Schema portability" warnings are about fields that can be `null`; they do not affect the calls.

To start over, stop the Inspector (Ctrl+C), run `npm run reset` and start it again.

## Storage and reset

- One SQLite file: `data/community-bridge.db` (not committed). Set `DB_PATH` to use another file. Data stays in the file across restarts. Every server process, whatever its `STAFF_ID`, uses the same file.
- **Only `npm run reset` creates or resets the database.** The server never does. With no database file it prints the message below on stderr and exits with a non-zero code:

  ```
  Database not found at data/community-bridge.db
  Run "npm run reset" first to create the schema and seed data.
  ```
- Reset is repeatable: every run gives the same starting state. Seed data: two nonprofits (A "Community Bridge", B "Harbor Aid"), each with staff, participants and funds; all fund totals zero; no requests. A reset that fails halfway leaves no database file behind. Stop running servers before a reset.
- Seed identities: `a_caseworker_1`, `a_manager_1`, `a_manager_2`, `a_finance_1` (nonprofit A) and `b_caseworker_1`, `b_manager_1`, `b_finance_1` (nonprofit B). Funds: `a_fund_1` $10,000.00, `a_fund_2` $500.00, `b_fund_1` $8,000.00.
- Logs go to stderr, one line per tool call: time, staff id, tool, and `OK` or `<status> <code>`. Purposes, reasons and names are never logged. stdout carries MCP protocol messages only.

## Connecting an MCP client

One server process serves one staff member. Add one entry per person you want to act as:

```json
{
  "mcpServers": {
    "community-bridge-manager": {
      "command": "npm",
      "args": ["--silent", "--prefix", "<project dir>", "start"],
      "env": { "STAFF_ID": "a_manager_1" }
    }
  }
}
```

- `--silent`: plain `npm start` prints npm's banner (`> name@version start ...`) on stdout, which corrupts the protocol (spec question 2 below; checked with npm 11.7.0, and `--silent --prefix` gives clean stdout). `--prefix <project dir>` lets the client start it from any folder.
- `STAFF_ID` must match a staff id exactly, including letter case; spaces around it are ignored. If it is missing or unknown, the server still starts and lists its tools, but every call fails with `401 UNAUTHENTICATED`.
- Run `npm run reset` first, and make sure Node 22 is the `node` on the client's `PATH`.

## The demo

`npm run demo` (`src/demo.ts`) is a real MCP client. Its first line says that it resets the database it uses (`DB_PATH` or the default file), so stop any server that uses that file first. It then starts one server process per staff member (`a_caseworker_1`, `a_manager_1`, `a_finance_1`, `b_caseworker_1`) and prints each call and its answer. It takes a few seconds. The real output is under [Test results](#test-results).

- **The flow:** look up a participant and a fund; create a request; send the identical call again (same idempotency key, `created: false`); approve; pay; funding summary. Then create a second request, reject it with a reason and read it back: the reason is kept and the fund totals do not move.
- **Failure cases:** a case worker tries to approve (403); a manager asks for another nonprofit's request (404, identical to an unknown id); a second payment (409); two requests of $400.00 on the $500.00 fund, where the second approval fails (422); a request larger than the whole fund (422).
- **The end:** each fund's totals are compared with the sums of its requests. The demo closes every client, reports any client that did not close, and exits with 0 only if every check passed.

To look at the data yourself afterwards (needs the `sqlite3` tool; stored totals next to the sums of the requests, in cents):

```
sqlite3 data/community-bridge.db "SELECT f.id, f.committed_cents, (SELECT COALESCE(SUM(amount_cents),0) FROM requests r WHERE r.fund_id=f.id AND r.status='APPROVED') AS approved_sum, f.paid_cents, (SELECT COALESCE(SUM(amount_cents),0) FROM requests r WHERE r.fund_id=f.id AND r.status='PAID') AS paid_sum FROM funds f"
```

## Dependencies

All versions are exact (no `^` or `~`) and `package-lock.json` is committed; `tests/unit/dependencies.test.ts` checks this.

| Package | Version | Why |
|---------|---------|-----|
| `@modelcontextprotocol/server` | 2.5.0 | The MCP server: tool registration, stdio transport, the `tools/call` middleware used for identity, role and input checks. The middleware API is marked experimental, so the version is pinned exactly. |
| `@modelcontextprotocol/client` | 2.5.0 | The MCP client used by the tests and the demo. It starts server processes and talks to them over stdio. |
| `zod` | 4.6.7 | Input and output schemas. The JSON Schema shown to clients is generated from them. |
| `better-sqlite3` | 13.2.0 | The SQLite driver. Synchronous, with `BEGIN IMMEDIATE` transactions. |
| `tsx` | 4.23.15 | Runs the TypeScript directly: no build step. |
| `typescript` | 7.0.2 | Type checking only (`npx tsc --noEmit`). |
| `vitest` | 5.1.2 | Test runner. |
| `vite` | 8.4.2 | Not in `package.json`. npm installs it because `vitest` lists it as a peer dependency; the lockfile pins it. |
| `@types/node` | 22.20.7 | Type definitions, matched to the Node 22 runtime. |
| `@types/better-sqlite3` | 9.6.0 | Type definitions for the database driver. **Caveat:** `better-sqlite3` 13.2.0 ships none, and the newest published version of this package (9.6.0) was written for an older major version. The functions used (open, `pragma`, prepared statements, `transaction().immediate()`) are the same in both. Development only. |

## How competing approvals are handled

Each staff member has their own server process, but all processes share one SQLite file, and SQLite allows one writer at a time. Two managers approve $400.00 each against a fund with $500.00 available:

```
 Manager 1: BEGIN IMMEDIATE   -> gets the write turn
 Manager 2: BEGIN IMMEDIATE   -> waits (busy_timeout, up to 5 seconds)
 Manager 1: 500 >= 400 ?  yes -> reserve 400, status APPROVED, COMMIT
 Manager 2: gets the turn, 100 >= 400 ?  no -> rollback, 422 INSUFFICIENT_FUNDS
```

Three layers stop an overspend (`spec/database/00-connection-setup.md`):

1. **The write turn.** Every write (create, approve, reject, pay) runs in one `BEGIN IMMEDIATE` transaction, so the turn is taken before anything is read. Two approvals can never read the same "before" state. `WAL` mode and `busy_timeout = 5000` make the waiting writer wait instead of failing with a lock error (`src/db/connection.ts`).
2. **A conditional reserve.** The check and the reservation are one statement: `UPDATE funds SET committed_cents = committed_cents + :amount WHERE ... AND allocation_cents - committed_cents - paid_cents >= :amount`. No row changed means insufficient funds (`src/tools/approve-request.ts`). The amount is bound as `CAST(? AS INTEGER)`: better-sqlite3 binds a JavaScript number as a real number, and the cast keeps the sum and the comparison in whole cents.
3. **A table constraint.** `CHECK (committed_cents + paid_cents <= allocation_cents)` refuses an overspent fund even if the code above had a bug.

**Proof: `AC-05`** (`tests/acceptance/ac-05-competing-approvals.e2e.test.ts`). It has 20 rounds, each from a fresh reset, with three separate server processes (the case worker, `a_manager_1` and `a_manager_2`) and two $400.00 requests on `a_fund_2`. The overlap is forced, not left to timing luck: the test first takes the database's write lock itself (`BEGIN IMMEDIATE` on a connection of its own) and holds it for 300 ms while it sends both approvals at the same moment, one from each manager's process. Both servers have to wait for the lock, and the test checks that neither answers while it is held. When the test lets go, one approval takes the turn and commits, and the other takes it next and sees the balance the first one left. Every round requires exactly one success and one `422 INSUFFICIENT_FUNDS` (never a lock error or `INTERNAL_ERROR`), one request `APPROVED` and one `PENDING`, and the fund at 400.00 / 0.00 / 100.00, in the answers and in the database.

The test did not always hold the lock. Its first version raced the two processes without forcing the overlap, and the reviewer found that a regression to a deferred transaction could pass it by timing luck (`notes/ai-log.md`, wrong output 8). With the held lock, the mutation runs recorded in the log fail the test in 20 of 20 rounds each: a deferred transaction, and a reserve without the balance check (an unconditional `UPDATE`). The demo shows the same refusal one call after the other; `AC-05` is the real race.

## Requirement, implementation, test

Implementation paths are under `src/`. `tools/*` means the tool file named in `spec/tools/`. Tests carry the `AC` id in the file name and in the test titles. The table after this one lists the test files.

| Requirement | Implemented in | Tested by |
|-------------|----------------|-----------|
| AUTH-1 | `core/identity.ts` (`resolveCaller`), run on every call by `mcp/pipeline.ts`; `STAFF_ID` read in `mcp/server.ts` | AC-01, AC-18 |
| AUTH-2 | `core/identity.ts` (trim, exact match, 401); the server starts without an identity and `tools/list` skips the pipeline | AC-18, `unit/identity.test.ts` |
| AUTH-3 | strict input schemas with no identity fields (`tools/*`); unknown fields rejected when `mcp/pipeline.ts` validates input | AC-19 |
| ROLE-1 | `allowedRoles` of the five read tools (`tools/*`) | AC-15 |
| ROLE-2 | `allowedRoles` in `tools/create-request.ts` | AC-01, AC-14 |
| ROLE-3 | `allowedRoles` in `tools/approve-request.ts`, `tools/reject-request.ts` | AC-01, AC-14 |
| ROLE-4 | `allowedRoles` in `tools/record-payment.ts` | AC-01, AC-14 |
| ROLE-5 | role step of `mcp/pipeline.ts`, before input checks and before any lookup | AC-14, AC-20 |
| TENANT-1 | every query filters by the caller's nonprofit (`REQUEST_SELECT` in `core/format.ts` plus `WHERE`; `tools/*`) | AC-16 |
| TENANT-2 | same filter; no row means `NOT_FOUND`, the same answer as for an unknown id | AC-16 |
| TENANT-3 | lookups in `tools/create-request.ts`; composite foreign keys in `db/schema.sql` | AC-17, `unit/database-constraints.test.ts` |
| REQ-1 | `tools/create-request.ts` | AC-01 |
| REQ-2 | status guard (`UPDATE ... WHERE status = <expected>`) in `tools/approve-request.ts`, `reject-request.ts`, `record-payment.ts`; `CHECK`s in `db/schema.sql` | AC-01, AC-13 |
| REQ-3 | no edit tool: `tools/index.ts` lists exactly 9 tools; no code updates a request's content columns | AC-18 |
| REQ-4 | `created_*`, `decided_*`, `paid_*` columns in `db/schema.sql`, set by the four write tools | AC-01 |
| REQ-5 | `tools/get-request.ts`, `tools/list-requests.ts` (20 per page, newest first, `has_more`) | AC-09, AC-26 |
| REQ-6 | `tools/create-request.ts` (compares with the fund's allocation) | AC-06 |
| REQ-7 | `tools/reject-request.ts`; `rejection_reason` in `core/format.ts` | AC-02, and step 6 of the demo |
| FUND-1 | `formatFund` in `core/format.ts` (available computed in cents); `tools/get-funding-summary.ts` | AC-01, AC-04 |
| FUND-2 | `tools/create-request.ts` reads the fund (for `REQ-6`) but never changes fund totals | AC-01 |
| FUND-3 | conditional `UPDATE funds` in `tools/approve-request.ts` | AC-01, AC-03, AC-04 |
| FUND-4 | `tools/reject-request.ts` never reads or changes fund totals (it reads the fund's name only, through `REQUEST_SELECT`) | AC-02, and step 6 of the demo |
| FUND-5 | `tools/record-payment.ts` (committed to paid) | AC-01, AC-12 |
| FUND-6 | `BEGIN IMMEDIATE` and the conditional reserve (`tools/approve-request.ts`); WAL and `busy_timeout` (`db/connection.ts`); `CHECK` (`db/schema.sql`) | AC-05, `unit/connection.test.ts` |
| FUND-7 | totals and status change in one transaction (approve, pay); `CHECK (committed + paid <= allocation)` | AC-07, `sys-1-write-rollback.test.ts`, and the totals check at the end of the other write scenarios and of the demo |
| FUND-8 | `tools/get-funding-summary.ts` | AC-01 |
| RETRY-1 | key lookup in `tools/create-request.ts`; `UNIQUE (nonprofit_id, idempotency_key)` | AC-09 |
| RETRY-2 | same lookup compares participant, fund, amount, purpose; `IDEMPOTENCY_CONFLICT` | AC-10 |
| RETRY-3 | status guard in approve, reject, pay: `INVALID_STATE` with `current_status` | AC-11, AC-12, AC-13 |
| RETRY-4 | a repeat stops at the status guard before any money moves | AC-09, AC-11, AC-12 |
| INPUT-1 | `core/money.ts` (`amountSchema`, `toCents`, `formatCents`) | AC-08, AC-21, `unit/money.test.ts` |
| INPUT-2 | `*_cents` columns in `db/schema.sql`; integer and string operations only in `core/money.ts`; amounts reach SQL as `CAST(? AS INTEGER)` (`tools/create-request.ts`, `approve-request.ts`, `record-payment.ts`) | AC-08 |
| INPUT-3 | `validateInput` in `core/errors.ts`, called by `mcp/pipeline.ts`; each tool's `inputSchema` | AC-21 |
| INPUT-4 | each tool's `outputSchema`, registered in `mcp/server.ts` | AC-01 |
| INPUT-5 | `purpose` in the input schema of `tools/create-request.ts` (trimmed, 1 to 200) | AC-21 |
| SYS-1 | checks run before any write; every write is one transaction that rolls back on any failure | AC-03, AC-13, AC-14, AC-21, `sys-1-write-rollback.test.ts` |
| SYS-2 | one SQLite file (`db/connection.ts`) | AC-22 |
| SYS-3 | `db/reset.ts`; `openDatabaseOrExit` in `db/connection.ts`, called by `mcp/server.ts` | AC-23, `unit/reset-failure.test.ts` |
| SYS-4 | `mcp/logging.ts` writes to stderr; no file in `src/` writes to stdout except the client program `demo.ts` | AC-24 |
| SYS-5 | the 9 tools of `tools/index.ts`, registered by `mcp/server.ts`; `tools/list-participants.ts` and `tools/list-funds.ts` are the two lookup tools | AC-18 |
| SYS-6 | exact versions, lockfile and `engines` in `package.json`; this README | `unit/dependencies.test.ts` (inspection, automated) |
| SYS-7 | `ToolError`, `toErrorBody`, `errorResult` in `core/errors.ts`; the wrapper in `mcp/pipeline.ts` | AC-25, `unit/errors.test.ts` |
| SYS-8 | fixed order in `mcp/pipeline.ts`: identity, role, input, then the tool | AC-20 |

Test files by acceptance criterion. Files are in `tests/acceptance/`; a name starting with `unit/` is in `tests/unit/`. The `*.e2e.test.ts` files start real server processes and drive them with the MCP client, against the real tools. `ac-18`, `ac-19-identity-input-pipeline`, `ac-20-order-pipeline`, `ac-24` and `ac-25-error-shape-pipeline` also start real server processes (some with stub tools, because they were written before the real tools existed). The other files call the tool code, or the reset, on a test database.

| AC | Test files |
|----|------------|
| AC-01 | `ac-01-full-flow.e2e.test.ts` |
| AC-02 | `ac-02-reject.test.ts` |
| AC-03 | `ac-03-insufficient-funds.test.ts` |
| AC-04 | `ac-04-exact-boundary.test.ts` |
| AC-05 | `ac-05-competing-approvals.e2e.test.ts` |
| AC-06 | `ac-06-amount-exceeds-allocation.test.ts` |
| AC-07 | `ac-07-fund-totals.test.ts` |
| AC-08 | `ac-08-exact-cents.test.ts`, `unit/money.test.ts` |
| AC-09 | `ac-09-create-retry.test.ts` |
| AC-10 | `ac-10-idempotency-conflict.test.ts` |
| AC-11 | `ac-11-approve-repeated.test.ts` |
| AC-12 | `ac-12-payment-repeated.test.ts` |
| AC-13 | `ac-13-transitions.test.ts` |
| AC-14 | `ac-14-write-permissions.e2e.test.ts` |
| AC-15 | `ac-15-read-all-roles.test.ts`, `ac-15-read-permissions.e2e.test.ts` |
| AC-16 | `ac-16-read.test.ts`, `ac-16-write.test.ts` |
| AC-17 | `ac-17-create-across-nonprofits.test.ts` |
| AC-18 | `ac-18-identity.test.ts`, `unit/identity.test.ts` |
| AC-19 | `ac-19-identity-input-pipeline.test.ts` (all four rows; row 3 with stub tools), `ac-19-identity-in-input.e2e.test.ts` (rows 3 and 4, real tools) |
| AC-20 | `ac-20-order-pipeline.test.ts` (rows 1 to 3 with stub tools, rows 1 and 2 also on the real server), `ac-20-order-of-checks.e2e.test.ts` (rows 1 to 4, real tool) |
| AC-21 | `ac-21-invalid-input.test.ts`, `unit/money.test.ts` |
| AC-22 | `ac-22-restart.e2e.test.ts` |
| AC-23 | `ac-23-reset.test.ts` (rows 1 and 2; row 3 on the startup check alone, with `ac-23-start.fixture.ts`), `ac-23-missing-database.e2e.test.ts` (row 3, real server) |
| AC-24 | `ac-24-logs.test.ts` |
| AC-25 | `ac-25-error-shape-pipeline.test.ts` (400, 401, 403, 500; 404, 409, 422 with stub tools), `ac-25-business-errors.e2e.test.ts` (404, 409, 422, real tools), `unit/errors.test.ts` (the two functions that build the error result; the 500 carries no internal detail) |
| AC-26 | `ac-26-paging.test.ts` |
| no AC id | `sys-1-write-rollback.test.ts` (SYS-1, FUND-7), `unit/reset-failure.test.ts` (SYS-3), `unit/errors.test.ts` (SYS-7), `unit/dependencies.test.ts` (SYS-6), `unit/connection.test.ts` (FUND-6, SYS-2), `unit/database-constraints.test.ts` (the schema's constraints), `unit/database-helper.test.ts` (the shared test database), `unit/read-tools.test.ts` (the five read tools) |

## Test results

### Full suite: `npm test`

Run by the orchestrator on main `729e37d` (T0 to T6 and every review fix) at 01:48 IST on 2026-12-09, on macOS with Node 22.20.0 and npm 11.7.0. The T7 commit (`ebd5ed2`) adds only `src/demo.ts` and `README.md`, no test. The suite ran three times in a row on `729e37d`. Every run gave 42 test files and 387 tests, all passed, exit code 0, in 35.79 s, 36.50 s and 35.86 s. No server process was left running. A fourth run, on `ebd5ed2` (T7 itself, after the fast-forward), gave the same result: 42 files, 387 of 387 tests, exit code 0, in 96.42 s, and no server process left running. The output of the first run, with the project folder shown as `<project dir>`:

```
> community-bridge-mcp@0.1.0 test
> vitest run


 RUN  v5.1.2 <project dir>


 Test Files  42 passed (42)
      Tests  387 passed (387)
   Start at  01:48:27
   Duration  35.79s (tests 92%, import 7%, transform 1%)
```

### Type check: `npx tsc --noEmit`

Run on `729e37d` plus the T7 commit (`ebd5ed2`): no output, exit code 0. The run on `729e37d` alone also gave exit code 0.

### Demo: `npm run demo --silent`

Run on 2026-12-09 02:06 IST (macOS, Node 22.20.0, npm 11.7.0), after `npm run reset` (exit code 0): exit code 0, "all 47 checks passed", 4 seconds, nothing on stderr. The output below is unedited except that the project folder in the first line is shown as `<project dir>`. The three fund totals match the sums of their requests; the `sqlite3` query under [The demo](#the-demo) gave the same numbers.

<details>
<summary>Full output (108 lines)</summary>

```
Resetting the database at <project dir>/data/community-bridge.db before the demo: everything in it is deleted ("npm run reset" does the same).
Starting one server process per staff member (npx tsx src/mcp/server.ts, STAFF_ID set in its environment):
  a_caseworker_1, a_manager_1, a_finance_1, b_caseworker_1 (a_ is nonprofit A "Community Bridge", b_ is nonprofit B "Harbor Aid")
Tools offered (9): list_participants, list_funds, create_request, approve_request, reject_request, record_payment, get_request, list_requests, get_funding_summary
     check: the server offers exactly 9 tools: yes

== The flow: look up, create, approve, pay, summary, reject ==

1. Look up the participant and the fund (case worker)
   a_caseworker_1  list_participants  name contains "ram"
     -> OK  a_participant_1 (Ramesh Kumar)
   a_caseworker_1  list_funds  name contains "housing"
     -> OK  a_fund_1 (Housing Assistance Grant)

2. Create a request, then send the identical call again (same idempotency key)
   a_caseworker_1  create_request  amount "300", key demo-rent-march-1
     -> OK  PENDING  created: true  request 1e8b57a9: 300.00 for Ramesh Kumar from Housing Assistance Grant
   a_caseworker_1  create_request  the identical call again
     -> OK  PENDING  created: false  request 1e8b57a9: 300.00 for Ramesh Kumar from Housing Assistance Grant
     check: the retry returned the same request and created nothing: yes
   a_caseworker_1  get_funding_summary  a_fund_1 (nothing is reserved yet)
     -> OK  a_fund_1: committed 0.00, paid 0.00, available 10000.00 (allocation 10000.00)

3. Approve (program manager)
   a_manager_1  approve_request  request 1e8b57a9
     -> OK  APPROVED by a_manager_1; a_fund_1: committed 300.00, paid 0.00, available 9700.00 (allocation 10000.00)

4. Record the payment (finance)
   a_finance_1  record_payment  request 1e8b57a9
     -> OK  PAID by a_finance_1; a_fund_1: committed 0.00, paid 300.00, available 9700.00 (allocation 10000.00)

5. Funding summary (finance)
   a_finance_1  get_funding_summary  a_fund_1
     -> OK  a_fund_1: committed 0.00, paid 300.00, available 9700.00 (allocation 10000.00)
     check: committed 0.00, paid 300.00, available 9700.00, as in the specification: yes

6. Create a request and reject it with a reason (program manager); a rejection moves no money
   a_caseworker_1  create_request  amount "150.00", Deposit for a new flat
     -> OK  PENDING  created: true  request a3b01e8c: 150.00 for Alicia Brooks from Housing Assistance Grant
   a_manager_1  reject_request  request a3b01e8c, reason "Outside this fund's purpose"
     -> OK  REJECTED by a_manager_1, reason "Outside this fund's purpose"
     check: the request is REJECTED, decided by a_manager_1, with the reason: yes
   a_manager_1  get_request  request a3b01e8c
     -> OK  REJECTED by a_manager_1, reason "Outside this fund's purpose"
     check: get_request returns the same reason: yes
   a_finance_1  get_funding_summary  a_fund_1 (nothing reserved, nothing paid out)
     -> OK  a_fund_1: committed 0.00, paid 300.00, available 9700.00 (allocation 10000.00)
     check: the fund totals are the same as before the request was created: yes

== Failure cases: each one is refused and changes no money ==

Setup: two requests of $400.00 on a_fund_2, which has an allocation of $500.00
   a_caseworker_1  create_request  amount "400.00", Bus passes for March
     -> OK  PENDING  created: true  request 8ef0b159: 400.00 for Alicia Brooks from Transportation Fund
   a_caseworker_1  create_request  amount "400.00", Car repair to get to work
     -> OK  PENDING  created: true  request f7da2fd6: 400.00 for Ramesh Kumar from Transportation Fund

7. Wrong role: the case worker tries to approve
   a_caseworker_1  approve_request  request 8ef0b159
     -> 403 FORBIDDEN: case_worker may not call approve_request

8. Another nonprofit's request: a manager of nonprofit A tries to approve one of nonprofit B
   b_caseworker_1  create_request  amount "250.00", Utility bill (nonprofit B)
     -> OK  PENDING  created: true  request fa324e07: 250.00 for Tom Nguyen from Utilities Relief Fund
   a_manager_1  approve_request  request fa324e07 of nonprofit B
     -> 404 NOT_FOUND: Request not found
   a_manager_1  approve_request  an id that does not exist
     -> 404 NOT_FOUND: Request not found
     check: the answer is the same as for an id that does not exist: yes
   b_caseworker_1  get_request  request fa324e07, read by its own nonprofit
     -> OK  PENDING
     check: the request of nonprofit B is still PENDING: yes

9. A second payment of the same request
   a_finance_1  record_payment  request 1e8b57a9 again
     -> 409 INVALID_STATE: Request is PAID, expected APPROVED  [details: current_status PAID]
     check: the error reports the current status, PAID: yes
   a_finance_1  get_funding_summary  a_fund_1 (the money moved once)
     -> OK  a_fund_1: committed 0.00, paid 300.00, available 9700.00 (allocation 10000.00)
     check: paid is still 300.00: yes

10. Two requests of $400.00 on a fund with $500.00: the second approval fails
   a_manager_1  approve_request  request 8ef0b159
     -> OK  APPROVED; a_fund_2: committed 400.00, paid 0.00, available 100.00 (allocation 500.00)
   a_manager_1  approve_request  request f7da2fd6
     -> 422 INSUFFICIENT_FUNDS: Fund has 100.00 available, request needs 400.00  [details: requested 400.00, available 100.00]
     check: the error says: requested 400.00, available 100.00: yes
   a_manager_1  get_request  request f7da2fd6
     -> OK  PENDING
     check: the second request is still PENDING: yes
   (Two managers approving at the same moment, from two server processes, is tested by AC-05, 20 rounds.)

11. A request larger than the whole fund
   a_caseworker_1  create_request  amount "800.00" on a_fund_2 (allocation 500.00)
     -> 422 AMOUNT_EXCEEDS_ALLOCATION: Amount 800.00 is larger than the fund's allocation of 500.00  [details: allocation 500.00]
     check: the error states the allocation, 500.00: yes

== The fund totals against the sums of the requests ==
   Each fund is read with get_funding_summary and its requests with list_requests (whole cents, no rounding).
   committed must equal the sum of the APPROVED requests, paid the sum of the PAID requests.

   a_fund_1 Housing Assistance Grant        2 requests   committed 0.00 vs 0.00   paid 300.00 vs 300.00   MATCH
   a_fund_2 Transportation Fund             2 requests   committed 400.00 vs 400.00   paid 0.00 vs 0.00   MATCH
   b_fund_1 Utilities Relief Fund           1 request    committed 0.00 vs 0.00   paid 0.00 vs 0.00   MATCH

Closed 4 client connection(s); the server processes have stopped.
Result: all 47 checks passed.
The database now holds the demo data. Run "npm run reset" to start clean again.
```

</details>

### Hand test with a client (not part of `npm test`)

**Part 1: raw JSON-RPC.** Run by the orchestrator at 01:38 to 01:40 IST on main `6658eaf`. Since `6658eaf`, the only change under `src/` is the new `src/demo.ts`. The full transcript is in [`notes/hand-test.md`](notes/hand-test.md).

- **The Claude Code CLI as the MCP client did not run.** The plan was `claude -p --mcp-config <file> --strict-mcp-config`, with one server per caller. The four servers started through the documented client command (`npm --silent --prefix <project dir> start`, `STAFF_ID` and `DB_PATH` in `env`) and connected: 4 servers with 9 tools each, 36 tools. But the CLI could not run the prompt: "Failed to authenticate: OAuth session expired and could not be refreshed" (`claude auth status`: `loggedIn: false`). Signing in is for the user, so it was not done.
- **Raw MCP JSON-RPC: 24 of 24 steps as expected.** A throwaway Python client without the MCP SDK started five server processes exactly as the client configuration does (`a_caseworker_1`, `a_manager_1`, `a_finance_1`, `b_manager_1` of nonprofit B, and one with no `STAFF_ID`), against one fresh database. It listed the tools (9 each) and made the calls: create and retry, approve, pay, a case worker approving (403), another nonprofit's request and fund (404), a repeated approve and a repeated payment (409), an amount above the allocation and an approval above the available funds (422), a number instead of a string for the amount, an extra `staff_id` field (400), and a call with no `STAFF_ID` (401). Every process exited 0; no line on stdout was anything but a protocol message; each call left one log line on stderr; and the fund totals in SQLite equal the sums of the requests. A first run scored 20 of 22: the two misses were mistakes in the throwaway script (it called `get_funding_summary` without the required `fund_id`, and the server's 400 was right). The script was corrected and run again on a fresh database.

**Part 2: Claude as the MCP client.** Run at about 02:30 IST on 2026-12-09, on main `6d35ca8`, by a second Claude Code session (Sonnet 5.5, in the desktop app). Nothing in `src/mcp` or `src/tools` has changed since `6658eaf`, the commit part 1 ran on.

- **Setup.** The session loaded 5 MCP servers from an uncommitted project `.mcp.json`, one per caller: `a_caseworker_1`, `a_manager_1`, `a_finance_1`, `b_manager_1`, and one with no `STAFF_ID`. All used the documented command (`npm --silent --prefix <project dir> start`) and a throwaway database, freshly reset.
- **Result: 26 of 27 steps as expected, 0 unexpected, 1 not sent.** The 27 steps were 26 scripted (steps 1 to 26) and 1 exploratory task (step 27), made through its own MCP tools. Covered: lists, create, an idempotent retry, a wrong role (403), another nonprofit (404), approve, a repeated approve (409), pay, a repeated pay (409), an amount over the allocation (422), insufficient funds (422), reject, a repeated reject (409), funding summaries in both nonprofits (cross-nonprofit: 404), `list_requests`, no identity (401), and an identity field in the input (400).
- **Not sent: step 12, an amount as a JSON number,** so 25 scripted calls went out. The session inferred that its client would send `300` as the string `"300"`, because the schema types `amount` as a string; it did not observe this. That check rests on part 1 (step 12 in its transcript) and on `AC-21`.
- **The exploratory task (step 27).** With no ids given, find the participant "Alicia" and the "Transport" fund with the list tools, then create a 25.50 request. It succeeded from the tool descriptions and input schemas alone.
- **Database afterwards,** checked by the orchestrator with `sqlite3`: 4 requests, all in integer cents: PAID 300.00, APPROVED 450.00, REJECTED 100.00 (its reason is stored) and PENDING 25.50. Each fund's committed total equals the sum of its APPROVED requests, and its paid total the sum of its PAID requests.
- **Three remarks from the client.** No tool description says which role may call a tool, and the `create_request` description does not mention the allocation cap; both are listed under [Next priorities](#next-priorities). It also found the `input:` prefix in step 26's validation message slightly odd.

### Failed and unrun checks

- **One flaky test during the build.** Of seven full runs on the main branch before its fix, two had one failing test (at 01:23, and the second of four reproduction runs at 01:25). Only the second was captured by name: the `AC-08` round-trip test in `tests/unit/money.test.ts` (a loop over 100,001 values), `Test timed out in 5000ms` while the machine was busy. It is a timing problem, not a wrong result. Fixed in commit `ddf850e` with an explicit 60 s timeout on that one test; the three final runs above passed.
- **The Claude Code CLI (`claude -p`) as the MCP client did not run:** it is signed out. Claude was run as the MCP client instead, from a second Claude Code session in the desktop app (part 2 of the hand test).
- **Not run:** Windows. The tests and the demo drive the server with the MCP client library, and part 1 of the hand test with raw JSON-RPC.
- **Part 2 did not check two things.** Step 12, an amount as a JSON number, was not sent; part 1's step 12 and `AC-21` cover it. Part 2 cannot see the servers' stdout, stderr or exit codes; part 1 checks those.
- **No skipped tests.** There is no `.skip`, `.only` or `.todo` under `tests/`. Every acceptance id, `AC-01` to `AC-26`, has at least one test.
- **`SYS-6` has no `AC` id.** The spec checks it by inspection; `tests/unit/dependencies.test.ts` automates the inspection (spec question 12).

One test file: `npx vitest run tests/acceptance/ac-05-competing-approvals.e2e.test.ts`.

## AI workflow

The build was split into tasks (`spec/plan.md`, T0 to T7). An orchestrator (Claude Opus 5.5) handed out the tasks, ran every gate itself and merged the branches; it wrote no product code. Builders wrote the code, parallel tasks in separate git worktrees. A read-only reviewer with a fresh context checked each diff against the spec. The running log is [`notes/ai-log.md`](notes/ai-log.md); the questions the spec left open are in [`notes/spec-questions.md`](notes/spec-questions.md).

| Role | Model | Job |
|------|-------|-----|
| Orchestrator | Opus 5.5 | Tasks, gates, merges. No product code. |
| `builder` | Sonnet 5.5 | Tasks where the spec maps directly to code (T0, T1, T3, T7) |
| `builder-critical` | Opus 5.5 | Money, transactions, tenant isolation, MCP SDK (T2, T4, T5, T6) |
| `reviewer` | Opus 5.5, read-only | Compares each diff with the spec. Reviews of T1, T3 and T7 ran on Sonnet to save time. |

Checks that did not rest on an agent's word:

- **Gates.** The orchestrator ran each task's gate itself. A builder's "tests pass" was not accepted (example 2 below shows why).
- **Reviews.** One read-only review per task, from the diff and the spec only. Findings were fixed in a separate `TN: fix review findings` commit.
- **`spec/` unchanged.** A hook (`.claude/hooks/protect-spec.mjs`) refuses edits of `spec/` in the main checkout; an attempted edit of `spec/requirements.md` was refused. The hook does not cover shell commands or worktree copies, so after every task the orchestrator ran `git diff --stat 723397f -- spec/` on the task's branch (the log shows it for T3 to T6). The diff is empty on the branch this README is on.
- **Tests from the spec.** Tests are written from `spec/acceptance.md`, named with the `AC` id, and assert on `status` and `code`, not on message text.
- **The end result.** The orchestrator ran `npm test` three times in a row on `729e37d` and once more on `ebd5ed2` (T7 itself, after the fast-forward), and tried the running servers by hand with a client (both under Test results). Claude itself was also used as the MCP client, by a second Claude Code session (part 2 of the hand test). The orchestrator paired each of the session's 28 calls to the server's tools with its result in the session's own transcript, and checked the database itself with `sqlite3`, so part 2's result does not rest on the session's word.

The human set the pace and the model choice: tasks overlap (00:45), no full suite after every task (00:52), Sonnet where possible and Opus where required (00:52). To meet the pace, the orchestrator ran T3 to T7 in parallel against an interface contract it wrote once T2's code landed.

Deviations from `spec/plan.md`, all made to finish faster and all in the log: tasks overlapped and reviews did not block the next task; T3 to T7 ran in parallel (the plan has T6 and T7 after T3 to T5); builders ran only their own tests, and the full suite ran on the main branch from 01:18 on, not after every merge (and three times in a row at the end, 01:48); T0 and T1 ran on stand-ins (a general-purpose agent given the agent file's instructions), because the custom agent types were not loaded in the session until 00:41. One commit per task, except T2 and T4 (two each), plus the review-fix commits (spec questions 3 and 17).

**Example 1: specification.** *Instruction:* build from `spec/`. The spec is read-only, and anything unclear or wrong is reported, not worked around (`CLAUDE.md` rule 1). *AI output:* before any code, the orchestrator read all of `spec/` and flagged that the client configuration in `spec/operations.md` starts the server with `npm start`, which the "Not yet verified" table of `spec/sdk-notes.md` lists. *Verification:* by running it. With npm 11.7.0, `npm start` writes npm's own banner lines (`> community-bridge-mcp@0.1.0 start`, `> tsx src/mcp/server.ts`) to stdout before the first protocol message, and a client would read them as garbage (`SYS-4`, `AC-24`). With `npm --silent --prefix <project dir> start` the first line on stdout is the protocol message. The spec was not changed; this is spec question 2, and the client configuration above uses the flags.

**Example 2: coding.** *Instruction:* task T4 for `builder-critical`: write the write tools; money is integer cents, with no floating-point arithmetic on money anywhere (`CLAUDE.md` rule 5). *AI output:* tools that update the fund in SQL such as `committed_cents + ?`; all of T4's tests passed (50 of 50). *Verification:* the reviewer read better-sqlite3's native binding code and found that it binds JavaScript numbers as doubles, so the arithmetic ran on real numbers. That is exact below 2^53, so no test could fail, but it is against rule 5. The orchestrator confirmed it with `SELECT typeof(1+?)`, which gives `real` (checked again for this README: `real`, and `integer` with `CAST(? AS INTEGER)`). The builder was sent back; `create_request`, `approve_request` and `record_payment` now bind amounts as `CAST(? AS INTEGER)` (fix commit `c4fdc95`).

**Example 3: verification.** *Instruction:* the T4 reviewer compares the diff with the spec (`SYS-1`: a failed write changes nothing; `FUND-7`). *AI output:* no test could fail if the write transactions were removed. Every business error is thrown before the first write, so nothing was ever rolled back, and all of T4's tests passed with or without the transactions. *Verification:* the reviewer's method was to ask which tests would still pass without `db.transaction(...)`; the answer was all of them. The fix is `tests/acceptance/sys-1-write-rollback.test.ts`: a trigger makes the second of the two writes fail, and the first write must be undone. The builder reported that the new test fails without the transaction; the orchestrator's gate on the fix passed (15 files, 52 of 52 tests, exit 0).

Wrong agent output, from the log (more detail in [`notes/ai-log.md`](notes/ai-log.md)):

| # | Task | What was wrong | How it was caught | Fix |
|---|------|----------------|-------------------|-----|
| 1 | T0, builder | Committed a lockfile that a fresh `npm install` rewrites (adds `"hasInstallScript": true` for better-sqlite3). Its report said a fresh clone stayed clean: it had run `npm ci`, which never rewrites the lockfile | The orchestrator ran the gate itself in a fresh clone and saw ` M package-lock.json`; the reviewer found the cause | Fix round 1 |
| 2 | T0, builder | `engines.node` was `22.x`, which admits Node 22.0 to 22.11, but the locked `vitest` needs 22.12 or newer | Reviewer, by reading the dependencies' own `engines` fields in the lockfile | Range is now `>=22.12.0 <23`; `unit/dependencies.test.ts` pins its shape |
| 3 | T4, builder-critical | No test could fail if the write transactions were removed: every business error came before the first write (example 3) | Reviewer, by checking which tests would still pass without `db.transaction(...)` | `sys-1-write-rollback.test.ts` (`c4fdc95`) |
| 4 | T4, builder-critical | Money arithmetic in SQL (`committed_cents + ?`) ran on real numbers, against rule 5 (example 2) | Reviewer, by reading better-sqlite3's binding code; the orchestrator confirmed it with `SELECT typeof(1+?)` | `CAST(? AS INTEGER)` (`c4fdc95`) |
| 5 | T7, builder | Reported the README as over an "about 3 pages" limit that no spec file sets | The orchestrator searched `spec/`, `CLAUDE.md` and the agent files: no such rule | Ruled: no length limit; cut repetition, keep the full requirement table |
| 6 | T2, builder-critical | The `AC-08` round-trip test loops over 100,001 values under vitest's default 5 s timeout; under parallel load it timed out in 2 of 7 full runs on main | The orchestrator: a full run on main failed once, so it reran the suite four times and caught the failing test by name | Explicit timeout on that one test (`ddf850e`) |
| 7 | T5, builder-critical | Implemented the ruling "a missing `arguments` counts as `{}`" with `?? {}`, which also turns `arguments: null` into `{}`, so invalid input passed | Reviewer, by reading the operator's semantics against the ruling and `INPUT-3` | `=== undefined`, and a test (`6658eaf`) |
| 8 | T6, builder-critical | `AC-05` raced two processes, but nothing forced the two transactions to overlap, so a deferred-transaction regression could pass by timing luck; its evidence of overlap came from a diagnostic it had deleted | Reviewer, by tracing what SQLite does when a deferred read upgrades to a write | The test holds the write lock while both approvals queue; mutation runs show it now fails on both regressions (`729e37d`) |

## Time spent and limitations

| Part | Time |
|------|------|
| Specification and plan | Not measured in this build. The `spec/` files existed before the build started; they were last changed at 23:36 on 2026-12-08. |
| Build from the spec by agents | The orchestrator started at 23:46 on 2026-12-08 (IST). The first commit, `723397f` (the specification), is dated 23:53:23. T0 done 00:28, T1 01:00, T2 01:04, T4 01:12, T3 01:13, T5 01:17, T6 01:23; final suite on `729e37d` at 01:48 (start and end of every task: [`notes/ai-log.md`](notes/ai-log.md)). |
| Total | From the first commit (23:53:23 on 2026-12-08) to the T7 commit `ebd5ed2` (at about 02:07 IST on 2026-12-09): about 2 h 14 min. Two more commits follow it: `T7: fix review findings` (README wording) and one that adds only the notes (`notes/`). After those come the hand-test commit `8c2c144` (`T7: hand test with Claude as the MCP client`, 02:38:38, 2 h 45 min 15 s after the first commit), a commit with its review fixes, and one more notes commit (`notes/` only). Later the same day came the MCP Inspector guide (`100ef3b`, 11:47:02), a commit with its review fixes, and a notes commit. |

Limitations:

- **Identity is trusted.** `STAFF_ID` comes from the launcher (assumption A6). There is no login. `spec/security.md` explains how OAuth would replace this one pipeline step; it is not built.
- **One machine, one SQLite file,** a small number of staff (A4). Writes happen one at a time, and a write that waits more than 5 seconds for its turn fails with `500 INTERNAL_ERROR`. A bigger deployment needs a client-server database with row-level locks (`SELECT ... FOR UPDATE` on the fund row); the transaction rule stays the same.
- **Idempotency covers create only.** A client that retries a create with a *new* key gets a second `PENDING` request. No money moves until a manager approves. Approve and pay are protected by the status guard instead of a key.
- **Money type in the database.** SQLite accepts any value in an `INTEGER` column (checked: `1.5` is accepted). Integer cents are guaranteed by the code and by the `CHECK`s, not by the column type (spec question 14). Amounts enter only through `core/money.ts` and reach SQL as `CAST(? AS INTEGER)`; that cast would cut off a fraction without a warning, but `toCents` only ever gives whole cents.
- **Paging by offset.** `list_requests` returns 20 requests per page, newest first, by offset. A request created between two page calls moves the rows, so one row can show up on two pages.
- **Protocol-level errors give 500, not 400.** The input checks (400) cover the tool's arguments only. A bad field in the MCP message itself, outside the arguments (for example `params.task: 5` in a `tools/call` request), is refused by the SDK and comes back as `500 INTERNAL_ERROR` with the message "Internal error"; the detail goes to stderr only. Checked on this build.
- **Simulated payments only,** always the full amount, once. No partial payments, refunds, cancellations or edits (non-goals).
- **Experimental SDK feature.** The `tools/call` middleware is marked experimental; the SDK version is pinned exactly.
- **Not checked:** behaviour on Windows. An AI assistant as the client was tried in one hand test, with Claude (see Test results).

## Spec questions

27 questions came up while building; the full list, with the choice made for each, is in [`notes/spec-questions.md`](notes/spec-questions.md). `spec/` was not changed. For each question the reading closest to `spec/requirements.md` was chosen and work continued. The numbers below are those of the list.

- **Spec text that disagrees with itself or with a rule (1, 2, 12, 13, 19, 23).** The database file is `data/community-bridge.db` in `operations.md` and `data/app.db` in a diagram: the first was used (1). `npm start` prints npm's banner on stdout, which breaks the protocol (`SYS-4`): the client configuration above adds `--silent --prefix` (2). `SYS-6` is "checked by inspection", but `npm test` needs a test to run: `tests/unit/dependencies.test.ts` automates the inspection (12). `npm install` runs a `node-gyp` step that needs Python 3 and make: listed under Prerequisites (13). `reject_request` must not read the `funds` table, but its output carries `fund_name`: only the name is read, never the totals (19). `CLAUDE.md` rule 9 forbids writing to stdout, but the demo must print: accepted for the demo, a client program that the server never loads (23).
- **Plan gaps (3 to 8, 17, 22, 27).** "One commit per task" against T4's "tests first, then code", and T2's split into code and tests: two commits each, and review fixes are separate `TN: fix review findings` commits (3, 17). `AC-14` is in no task's gate: tested in T6 through MCP (4). `AC-16` write rows, `AC-19`, `AC-20` and `AC-25` rows, and `AC-23` row 3 need code that other tasks write in parallel: each task tests what exists (stub tools in a test-only server for T5, the startup check on its own for T1), and T6 repeats them on the real server (5 to 7). `AC-15` cannot fail on tool logic because the role rule lives in the middleware: T6 also runs it through MCP (8). T6 needed more spec files than its "Reads" column lists (22). Tests for behaviour that only a requirement id names are named after that id (27).
- **Versions and types (9, 11).** `@types/node` was checked with 26.x, but the plan pins Node 22: pinned to 22.20.7 (9). `better-sqlite3` 13.2.0 ships no types and `@types/better-sqlite3` is not in the stack table: kept as a pinned dev dependency (see Dependencies) (11).
- **Behaviour the spec leaves open (10, 14, 15, 16, 18, 20, 21, 24, 25, 26).** Reset must give "exactly the same state", but seed rows have `created_at`: every seed row uses one fixed timestamp (10). The `*_cents` columns accept non-integers because the spec lists no type check: integer cents are kept by the code (14). A blank `DB_PATH` counts as unset, and a stale `-journal` file is deleted on reset (15). A call with no `arguments` counts as `{}`, but `arguments: null` is a 400 (16). `amount` is not trimmed (`" 300.00"` is a 400), while `purpose`, `reason` and ids are (18, 24). An unknown tool name gets a 400 in the one error shape (20). Errors the SDK raises after the tool wrapper become the generic 500 (21). Name sorting is byte-wise (25). "The same error" for a malformed amount means the same status and code, not the same message (26).

## Next priorities

1. **Real authentication:** HTTP transport and OAuth access tokens, as designed in `spec/security.md`. Only the identity step changes.
2. **A client-server database** with row-level locking, once more than one machine is involved.
3. **Integer money enforced by the schema** (`STRICT` tables or `typeof` checks), as a second layer behind the code (spec question 14).
4. **Business answers to `spec/open-questions.md`** (is a rejection reason mandatory? can allocations change?), then update the spec first, as the plan requires.
5. **Two small fixes:** stable paging for `list_requests` (a cursor instead of an offset), and a 400 instead of a 500 for a bad protocol-level field.
6. **Operations:** a request id in every log line, counters for `INSUFFICIENT_FUNDS` and `INTERNAL_ERROR`, and a scheduled run of the `FUND-7` totals check on live data.
7. **A line-by-line human review** of the money, transaction, pipeline and tenant-filter code, as a check that is independent of the reviewing agents.
8. **Tool descriptions:** say which role may call each tool, and mention the allocation cap in `create_request`. Both are notes from the hand test with Claude as the client: a client learns that its own role may not call a tool only from a 403, and `create_request`'s description does not mention the allocation cap. The descriptions are the spec's text word for word (`spec/tools/`), so these are notes on the spec, not defects.

# Hand test

Run by the orchestrator at 01:40 IST on main `6658eaf` (T0–T6 and every review fix up to then; T7 adds only the demo and README).

## Why not Claude Code as the MCP client

The plan was `claude -p --mcp-config <file> --strict-mcp-config`, with one server per caller. The four servers started through the documented client command (`npm --silent --prefix <project dir> start`, `STAFF_ID` and `DB_PATH` in `env`) and connected: 4 servers × 9 tools = 36 tools. But the CLI could not run the prompt: "Failed to authenticate: OAuth session expired and could not be refreshed". `claude auth status` reports `"loggedIn": false`. Logging in is for the user to do, so the same scenario was run as plain MCP JSON-RPC instead.

## How

A throwaway Python client (no MCP SDK) launches five server processes exactly as the client config does, against one fresh database (`npm run reset` with `DB_PATH` set). Each process gets a different `STAFF_ID`: `a_caseworker_1`, `a_manager_1`, `a_finance_1`, `b_manager_1` (nonprofit B), and none at all. For each process the client sends `initialize`, `notifications/initialized` and `tools/list`, then the `tools/call` requests below as single JSON lines on stdin. It reads stdout line by line and counts every line that is not JSON-RPC. At the end it closes stdin, waits for each process to exit, and checks the fund totals against the requests in SQLite.

A first run had two wrong expectations in the client script, not in the server: `get_funding_summary` was called without `fund_id`, which the spec requires (`tools/09`), and the server answered 400 `VALIDATION_ERROR` `fund_id: is required`. The script was corrected and run again on a fresh database. Result of that run:

```
cb_caseworker  initialize -> protocol 2025-06-18; tools/list -> 9 tools
cb_manager     initialize -> protocol 2025-06-18; tools/list -> 9 tools
cb_finance     initialize -> protocol 2025-06-18; tools/list -> 9 tools
cb_b_manager   initialize -> protocol 2025-06-18; tools/list -> 9 tools
cb_nobody      initialize -> protocol 2025-06-18; tools/list -> 9 tools

  1 PASS | cb_caseworker list_participants {}
         expected OK                           got OK a_participant_2, a_participant_1
  2 PASS | cb_caseworker list_funds {}
         expected OK                           got OK a_fund_1, a_fund_2
  3 PASS | cb_caseworker create_request {"participant_id": "a_participant_1", "fund_id": "a_fund_1", "amount":
         expected OK                           got OK id=fe890b3b… status=PENDING amount=300.00 created=True
  4 PASS | cb_caseworker create_request {"participant_id": "a_participant_1", "fund_id": "a_fund_1", "amount":
         expected OK                           got OK id=fe890b3b… status=PENDING amount=300.00 created=False
         retry returned the same id with created=false: True
  5 PASS | cb_caseworker approve_request {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected 403 FORBIDDEN                got 403 FORBIDDEN case_worker may not call approve_request
  6 PASS | cb_b_manager  approve_request {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected 404 NOT_FOUND                got 404 NOT_FOUND Request not found
  7 PASS | cb_manager    approve_request {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected OK                           got OK id=fe890b3b… status=APPROVED amount=300.00
  8 PASS | cb_manager    approve_request {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected 409 INVALID_STATE            got 409 INVALID_STATE Request is APPROVED, expected PENDING details={"current_status": "APPROVED"}
  9 PASS | cb_finance    record_payment {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected OK                           got OK id=fe890b3b… status=PAID amount=300.00
 10 PASS | cb_finance    record_payment {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected 409 INVALID_STATE            got 409 INVALID_STATE Request is PAID, expected APPROVED details={"current_status": "PAID"}
 11 PASS | cb_caseworker create_request {"participant_id": "a_participant_2", "fund_id": "a_fund_2", "amount":
         expected 422 AMOUNT_EXCEEDS_ALLOCATION got 422 AMOUNT_EXCEEDS_ALLOCATION Amount 800.00 is larger than the fund's allocation of 500.00 details={"allocation": "500.00"}
 12 PASS | cb_caseworker create_request {"participant_id": "a_participant_2", "fund_id": "a_fund_2", "amount":
         expected 400 VALIDATION_ERROR         got 400 VALIDATION_ERROR amount: Invalid input: expected string, received number
 13 PASS | cb_caseworker create_request {"participant_id": "a_participant_2", "fund_id": "a_fund_2", "amount":
         expected OK                           got OK id=a56de689… status=PENDING amount=450.00 created=True
 14 PASS | cb_manager    approve_request {"request_id": "a56de689-f3b8-41c7-9c29-d7dda75e3d30"}
         expected OK                           got OK id=a56de689… status=APPROVED amount=450.00
 15 PASS | cb_caseworker create_request {"participant_id": "a_participant_1", "fund_id": "a_fund_2", "amount":
         expected OK                           got OK id=4850acbc… status=PENDING amount=100.00 created=True
 16 PASS | cb_manager    approve_request {"request_id": "4850acbc-638f-4c25-a027-c8707044a60a"}
         expected 422 INSUFFICIENT_FUNDS       got 422 INSUFFICIENT_FUNDS Fund has 50.00 available, request needs 100.00 details={"requested": "100.00", "available": "50.00"}
 17 PASS | cb_finance    get_funding_summary {"fund_id": "a_fund_1"}
         expected OK                           got OK a_fund_1 allocation 10000.00 committed 0.00 paid 300.00 available 9700.00
17b PASS | cb_finance    get_funding_summary {"fund_id": "a_fund_2"}
         expected OK                           got OK a_fund_2 allocation 500.00 committed 450.00 paid 0.00 available 50.00
 18 PASS | cb_b_manager  get_funding_summary {"fund_id": "a_fund_1"}
         expected 404 NOT_FOUND                got 404 NOT_FOUND Fund not found
18b PASS | cb_b_manager  get_funding_summary {"fund_id": "b_fund_1"}
         expected OK                           got OK b_fund_1 allocation 8000.00 committed 0.00 paid 0.00 available 8000.00
 19 PASS | cb_b_manager  get_request {"request_id": "fe890b3b-5b0a-475b-9584-76566a5b48ca"}
         expected 404 NOT_FOUND                got 404 NOT_FOUND Request not found
 20 PASS | cb_manager    list_requests {}
         expected OK                           got OK 4850acbc… PENDING 100.00 a_fund_2; a56de689… APPROVED 450.00 a_fund_2; fe890b3b… PAID 300.00 a_fund_1
 21 PASS | cb_nobody     list_funds {}
         expected 401 UNAUTHENTICATED          got 401 UNAUTHENTICATED No caller identity: STAFF_ID is not set
 22 PASS | cb_caseworker list_funds {"staff_id": "a_manager_1"}
         expected 400 VALIDATION_ERROR         got 400 VALIDATION_ERROR input: Unrecognized key: "staff_id"

cb_caseworker  exit 0; non-protocol stdout lines: 0; stderr lines: 10
cb_manager     exit 0; non-protocol stdout lines: 0; stderr lines: 5
cb_finance     exit 0; non-protocol stdout lines: 0; stderr lines: 4
cb_b_manager   exit 0; non-protocol stdout lines: 0; stderr lines: 4
cb_nobody      exit 0; non-protocol stdout lines: 0; stderr lines: 1

stderr of cb_manager (one line per call):
   2026-12-08T20:10:23.802Z  a_manager_1     approve_request  OK
   2026-12-08T20:10:23.804Z  a_manager_1     approve_request  409 INVALID_STATE
   2026-12-08T20:10:23.818Z  a_manager_1     approve_request  OK
   2026-12-08T20:10:23.820Z  a_manager_1     approve_request  422 INSUFFICIENT_FUNDS
   2026-12-08T20:10:23.828Z  a_manager_1     list_requests    OK

Database check (integer cents, straight from SQLite):
   a_fund_1: allocation 1000000, committed 0 vs APPROVED sum 0, paid 30000 vs PAID sum 30000 -> MATCH
   a_fund_2: allocation 50000, committed 45000 vs APPROVED sum 45000, paid 0 vs PAID sum 0 -> MATCH
   b_fund_1: allocation 800000, committed 0 vs APPROVED sum 0, paid 0 vs PAID sum 0 -> MATCH
   requests: 3

RESULT: 24/24 steps as expected; failed steps: none
```

## Claude as the MCP client

The run above uses a small Python client written for the test. This run uses Claude itself as the client. The Claude Code CLI (`claude -p`) is still signed out, so a second Claude Code session in the desktop app ran the test. It called the tools through its own MCP connection.

| | |
|---|---|
| When | 02:31:21 to 02:32:12 IST on 2026-12-09 (first to last tool call), on main `6d35ca8`. Since `6658eaf`, the only change under `src/` is the new `src/demo.ts` |
| Client | Claude Code desktop session, model `claude-sonnet-5-5` |
| Servers | 5 from an uncommitted project `.mcp.json`, one per caller: `a_caseworker_1`, `a_manager_1`, `a_finance_1`, `b_manager_1`, and one with no `STAFF_ID`. Each ran `npm --silent --prefix <project dir> start` on one fresh, reset database |
| Steps | 1–26 are scripted, one call each. 27 is exploratory: no ids given; find "Alicia" and the "Transport" fund with the list tools, then create a 25.50 request |
| Result | **26 of 27 steps as expected, 0 unexpected, 1 not sent (step 12).** 28 calls to the server's tools in all |

The orchestrator checked every row below against the session's own transcript, pairing each tool call with its result.

| Step | Caller | Call | Expected | Got |
|---|---|---|---|---|
| 1 | caseworker | `list_participants {}` | 2 participants | same |
| 2 | caseworker | `list_funds {}` | 2 funds | same |
| 3 | caseworker | `create_request` a_participant_1, a_fund_1, `"300.00"`, key `claude-hand-0001` | PENDING, created true | same, id `bb4f33fa…` |
| 4 | caseworker | same call, same key | same id, created false | same |
| 5 | caseworker | `approve_request bb4f33fa…` | 403 FORBIDDEN | same |
| 6 | b_manager | `approve_request bb4f33fa…` | 404 NOT_FOUND | same |
| 7 | manager | `approve_request bb4f33fa…` | APPROVED | same |
| 8 | manager | same again | 409 INVALID_STATE | same |
| 9 | finance | `record_payment bb4f33fa…` | PAID | same |
| 10 | finance | same again | 409 INVALID_STATE | same |
| 11 | caseworker | `create_request` a_fund_2, `"800.00"` | 422 AMOUNT_EXCEEDS_ALLOCATION | same, allocation `"500.00"` in `details` |
| 12 | caseworker | `create_request` with `amount` as the JSON number `300` | 400 VALIDATION_ERROR | **not sent** |
| 13 | caseworker | `create_request` a_participant_2, a_fund_2, `"450.00"` | PENDING | same, id `76ddaf7c…` |
| 14 | manager | `approve_request 76ddaf7c…` | APPROVED | same |
| 15 | caseworker | `create_request` a_participant_1, a_fund_2, `"100.00"` | PENDING | same, id `0d07805e…` |
| 16 | manager | `approve_request 0d07805e…` | 422 INSUFFICIENT_FUNDS | same, available `"50.00"` |
| 17 | manager | `reject_request 0d07805e…`, reason "Outside this fund's purpose" | REJECTED | same |
| 18 | manager | same again | 409 INVALID_STATE | same |
| 19 | finance | `get_funding_summary a_fund_1` | 10000.00 / 0.00 / 300.00 / 9700.00 | same |
| 20 | finance | `get_funding_summary a_fund_2` | 500.00 / 450.00 / 0.00 / 50.00 | same |
| 21 | b_manager | `get_funding_summary a_fund_1` | 404 NOT_FOUND | same |
| 22 | b_manager | `get_funding_summary b_fund_1` | 8000.00 / 0.00 / 0.00 / 8000.00 | same |
| 23 | b_manager | `get_request bb4f33fa…` | 404 NOT_FOUND | same |
| 24 | manager | `list_requests {}` | 3: PAID 300.00, APPROVED 450.00, REJECTED 100.00 | same |
| 25 | nobody | `list_funds {}` | 401 UNAUTHENTICATED | same |
| 26 | caseworker | `list_funds {"staff_id": "a_manager_1"}` | 400 VALIDATION_ERROR | same |
| 27 | caseworker | `list_participants {"name": "Alicia"}`, `list_funds {"name": "Transport"}`, then `create_request` a_participant_2, a_fund_2, `"25.50"` | PENDING 25.50 | same, id `9e3c3dcb…` |

Summaries read allocation / committed / paid / available.

**Step 12 was not sent.** The schema types `amount` as a string. The session inferred that its client would send `300` as the string `"300"`, which passes validation and would add a stray request, so it did not send the call. That is an inference, not an observation. The JSON-number case is covered by step 12 of the raw run above (400 `VALIDATION_ERROR`, "expected string, received number") and by `tests/acceptance/ac-21-invalid-input.test.ts`.

Database check by the orchestrator (`sqlite3` on the session's database, after the run):

```
bb4f33fa-1c1e-41a7-bf38-eadf61114ecd  a_participant_1  a_fund_1  30000 integer  PAID
76ddaf7c-7217-4e1c-958c-ec9993eea8a7  a_participant_2  a_fund_2  45000 integer  APPROVED
0d07805e-6a02-4e8f-b3e5-a339db9e8352  a_participant_1  a_fund_2  10000 integer  REJECTED  Outside this fund's purpose
9e3c3dcb-ca17-4c5b-a824-43f062adcbc4  a_participant_2  a_fund_2   2550 integer  PENDING
a_fund_1: allocation 1000000, committed 0 vs APPROVED sum 0, paid 30000 vs PAID sum 30000 -> MATCH
a_fund_2: allocation 50000, committed 45000 vs APPROVED sum 45000, paid 0 vs PAID sum 0 -> MATCH
b_fund_1: allocation 800000, committed 0 vs APPROVED sum 0, paid 0 vs PAID sum 0 -> MATCH
```

What the client reported:

- Step 27 worked from the tool descriptions and schemas alone, with no guessing.
- Error messages were clear, and `details` was useful. It found the `input:` prefix in step 26's message slightly odd.
- No tool description says which role may call the tool. You learn it from the 403.
- `create_request`'s description does not mention the allocation cap.

The orchestrator checked with a script that all 9 tool descriptions in `src/tools/` match the spec's "Description (shown to the AI client)" text word for word. So the last two points are notes on the spec, not code defects.

This run cannot see the servers' stdout, stderr or exit codes. The raw run above checks those.

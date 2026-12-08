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

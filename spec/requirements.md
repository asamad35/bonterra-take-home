# Requirements

Every rule the system must satisfy, each with an ID. Tools, acceptance criteria, code and tests refer to these IDs.

---

## Users

| User            | Wants to                                                    |
|-----------------|-------------------------------------------------------------|
| Case worker     | Submit assistance requests for participants                 |
| Program manager | Approve or reject pending requests                          |
| Finance staff   | Record payments against approved requests                   |
| All three       | See requests, statuses and how much each fund has left      |

They reach the system through AI assistants or other MCP clients, not a UI.

## Workflow

```
 Case worker            Program manager              Finance
     |                        |                         |
  create request  ---->  approve / reject  ---->  record payment
   (PENDING)          (APPROVED / REJECTED)           (PAID)
```

## Goals

1. Money is never overspent.
2. No action has its financial effect twice.
3. Staff act only within their role and their own nonprofit.

## Non-goals

UI · real payments · OAuth implementation · remote hosting · LLM integration · MCP resources and prompts · participant intake · partial payments · cancellations · refunds · editing requests

---

## Requirement list

### AUTH: who is calling

| ID     | Requirement |
|--------|-------------|
| AUTH-1 | The caller is identified only by `STAFF_ID`, set when the server is launched. On every tool call the server resolves it to a staff record (role and nonprofit). |
| AUTH-2 | Surrounding whitespace in `STAFF_ID` is ignored; the rest must match a staff id exactly, including letter case. If it is missing, empty or unknown, every tool call fails with `UNAUTHENTICATED` (401). The server still starts and tools remain discoverable. |
| AUTH-3 | Tool arguments, prompts and stored text cannot change the caller's identity, role or nonprofit. Tool inputs have no such fields, and unknown fields are rejected. |

### ROLE: what the caller may do

| ID     | Requirement |
|--------|-------------|
| ROLE-1 | All three roles can read participants, funds, requests and funding summaries. |
| ROLE-2 | Only case workers can create requests. |
| ROLE-3 | Only program managers can approve or reject requests. |
| ROLE-4 | Only finance staff can record payments. |
| ROLE-5 | An action outside the caller's role fails with `FORBIDDEN` (403). The role is checked before the input and before any record is looked up (`SYS-8`). |

### TENANT: nonprofit boundaries

| ID       | Requirement |
|----------|-------------|
| TENANT-1 | Every read returns only records of the caller's nonprofit. |
| TENANT-2 | A record of another nonprofit behaves as if it does not exist: `NOT_FOUND` (404). |
| TENANT-3 | A request's participant and fund must belong to the same nonprofit as the request. Enforced by the server and by the database. |

### REQ: request life cycle

| ID    | Requirement |
|-------|-------------|
| REQ-1 | A case worker creates a request for an existing participant with a purpose, an amount and a fund. It starts as `PENDING`. |
| REQ-2 | Only these transitions are allowed: `PENDING → APPROVED`, `PENDING → REJECTED`, `APPROVED → PAID`. Anything else fails with `INVALID_STATE` (409). |
| REQ-3 | A request cannot be edited after submission. |
| REQ-4 | A request records who created, decided and paid it, and when. |
| REQ-5 | Staff can retrieve one request by id and list requests. |
| REQ-6 | A request whose amount is greater than the fund's total allocation is rejected at creation with `AMOUNT_EXCEEDS_ALLOCATION` (422), stating the allocation. The check uses the fixed allocation, not the available balance. |
| REQ-7 | A program manager may give an optional reason when rejecting (1 to 500 characters). It is stored with the request and returned whenever the request is read. |

### FUND: money

| ID     | Requirement |
|--------|-------------|
| FUND-1 | Each fund has a fixed allocation. `available = allocation − committed − paid`. |
| FUND-2 | Submitting a request does not change fund totals. |
| FUND-3 | Approving reserves the full amount (`committed += amount`) only if `available >= amount`. Otherwise it fails with `INSUFFICIENT_FUNDS` (422) and the request stays `PENDING`. |
| FUND-4 | Rejecting does not change fund totals. |
| FUND-5 | Paying moves the full amount from committed to paid. Available does not change. |
| FUND-6 | The approval check and the reservation are atomic. Competing approvals can never overspend a fund. |
| FUND-7 | Fund totals always equal the sums of the fund's `APPROVED` and `PAID` requests. |
| FUND-8 | Staff can retrieve a funding summary: allocation, committed, paid, available. |

### RETRY: repeated calls

| ID      | Requirement |
|---------|-------------|
| RETRY-1 | Creating a request requires an idempotency key. The same key with the same data returns the existing request and creates nothing. The response says whether the request was newly created (`created: true` or `false`). |
| RETRY-2 | The same key with different data fails with `IDEMPOTENCY_CONFLICT` (409) and creates nothing. |
| RETRY-3 | Repeating approve, reject or pay on a request that has already left the expected state fails with `INVALID_STATE` (409) and reports the current status. |
| RETRY-4 | No repeated call of any kind produces a second financial effect. |

### INPUT: validation and output

| ID      | Requirement |
|---------|-------------|
| INPUT-1 | Amounts are received as a decimal USD string (for example `"300.10"`) and converted by the server to integer cents. An amount must be greater than zero, with at most two decimal places and at most nine digits before the decimal point (maximum `999999999.99`). Amounts are returned as decimal USD strings with exactly two decimal places. |
| INPUT-2 | All money is stored and calculated as integer cents. |
| INPUT-3 | Every tool validates its input against a schema. Invalid input fails with `VALIDATION_ERROR` (400). |
| INPUT-4 | Every tool returns structured output that matches a defined output schema. |
| INPUT-5 | A request's purpose is required: 1 to 200 characters after trimming whitespace. |

### SYS: system behaviour

| ID    | Requirement |
|-------|-------------|
| SYS-1 | Any invalid or unauthorized action leaves business state unchanged. |
| SYS-2 | Data persists in local storage across restarts. |
| SYS-3 | A separate, repeatable setup/reset command recreates the schema and seed data (two nonprofits, each with staff, participants and funds). Running it any number of times gives the same starting state. Normal startup never resets data. |
| SYS-4 | The server runs over stdio. Logs go to stderr, never to protocol output. |
| SYS-5 | Tools are discoverable through MCP, including participant and fund lookup. |
| SYS-6 | Dependencies are pinned and documented. |
| SYS-7 | Every error, from any step, is returned in the one structured error shape. An unexpected failure returns `INTERNAL_ERROR` (500) with no internal detail, is logged to stderr, and leaves business state unchanged. |
| SYS-8 | Checks run in a fixed order: identity, role, input, then the tool's own checks (record, state, money). The first failing check answers; later checks do not run. |

---

## Assumptions

| #  | Assumption |
|----|------------|
| A1 | A staff member has exactly one role and belongs to exactly one nonprofit. |
| A2 | A participant belongs to exactly one nonprofit. |
| A3 | Staff, participants and funds are created by the seed only. |
| A4 | One machine, one local database, a small number of concurrent staff. |
| A5 | Clients reuse the same idempotency key when retrying a create. |
| A6 | The launcher that sets `STAFF_ID` is trusted. |
| A7 | "Records" readable by all three roles include participants and funds, not only requests. |
| A8 | A request larger than its fund's total allocation can never be approved, so it is refused at creation (`REQ-6`). This rule is our addition; the source document does not state it. |
| A9 | A rejection reason is optional, not mandatory. The source document does not mention one. |

---

## Error codes

| Status | Code                   | Meaning |
|:------:|------------------------|---------|
| 400    | `VALIDATION_ERROR`     | Input does not match the schema |
| 401    | `UNAUTHENTICATED`      | Caller identity missing or unknown |
| 403    | `FORBIDDEN`            | Caller's role may not do this |
| 404    | `NOT_FOUND`            | Record does not exist in the caller's nonprofit |
| 409    | `INVALID_STATE`        | Request is not in the state this action needs |
| 409    | `IDEMPOTENCY_CONFLICT` | Idempotency key reused with different data |
| 422    | `INSUFFICIENT_FUNDS`   | Fund does not have enough available money |
| 422    | `AMOUNT_EXCEEDS_ALLOCATION` | Requested amount is larger than the fund's total allocation |
| 500    | `INTERNAL_ERROR`       | Unexpected failure inside the server |

Every error is returned as a structured tool result:

```json
{ "status": 409, "code": "INVALID_STATE", "message": "Request is APPROVED, expected PENDING", "details": { "current_status": "APPROVED" } }
```

`status` follows HTTP conventions so the meaning is familiar and maps directly to an HTTP-hosted deployment. Over stdio there is no HTTP response; it is a field in the result. Clients should branch on `code`, which is unique; `status` is a category.

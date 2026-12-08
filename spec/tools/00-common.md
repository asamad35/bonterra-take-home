# Tools: common rules

Rules that apply to every tool. Individual tool files only describe what is specific to that tool.

---

## Tool index

| #  | Tool                  | Who can call                  | Changes data |
|----|-----------------------|-------------------------------|:------------:|
| 1  | `list_participants`   | all roles                     |      No      |
| 2  | `list_funds`          | all roles                     |      No      |
| 3  | `create_request`      | case worker                   |     Yes      |
| 4  | `approve_request`     | program manager               |     Yes      |
| 5  | `reject_request`      | program manager               |     Yes      |
| 6  | `record_payment`      | finance                       |     Yes      |
| 7  | `get_request`         | all roles                     |      No      |
| 8  | `list_requests`       | all roles                     |      No      |
| 9  | `get_funding_summary` | all roles                     |      No      |

Only tools are exposed. No resources, no prompts, no HTTP API.

---

## Pipeline: every tool call, in this order

```
 tool call
     |
     v
 1. Auth         who is calling?              -->  401 UNAUTHENTICATED
     |
     v
 2. Role         may this role call it?       -->  403 FORBIDDEN
     |
     v
 3. Validation   does input match the schema? -->  400 VALIDATION_ERROR
     |
     v
 ------------ above: one shared middleware / below: the tool itself ------------
     |
     v
 4. Tool logic   record in caller's nonprofit? -->  404 NOT_FOUND
                 request in the right state?   -->  409 INVALID_STATE
                 enough money?                 -->  422 INSUFFICIENT_FUNDS / AMOUNT_EXCEEDS_ALLOCATION
```

| Step       | Code lives in     | Rule comes from                     |
|------------|-------------------|-------------------------------------|
| Auth       | shared middleware | same for every tool                 |
| Role       | shared middleware | each tool's "who can call"          |
| Validation | shared middleware | each tool's own input schema        |
| Tool logic | the tool          | the tool                            |

- The first failing step answers. Later steps do not run.
- A new tool gets steps 1 to 3 automatically; it cannot skip them.
- Listing tools (`tools/list`) does not go through the pipeline. Tools are discoverable without an identity (`AUTH-2`).

Requirements: `AUTH-1` `AUTH-2` `AUTH-3` `ROLE-5` `INPUT-3` `SYS-1` `SYS-7` `SYS-8`

---

## Input rules

- Each tool has its own input schema. The "Input" table in a tool file is that schema.
- Schemas are strict: any field not listed is rejected with `VALIDATION_ERROR`.
- No tool accepts `staff_id`, `role` or `nonprofit_id`. These come only from the caller's identity.
- Strings are trimmed before length checks.
- Money in: a decimal USD string, for example `"300.10"` or `"100"` (`INPUT-1`). A JSON number is rejected, so no floating-point value ever enters the system. Maximum `999999999.99`, which keeps cents far inside the safe integer range.

## Money at the boundary

```
 client sends     "100.01"   -->   server stores and calculates   10001 (cents)
 client receives  "100.01"   <--   server formats                 10001 (cents)
```

| Input      | Stored  | Returned   |
|------------|--------:|------------|
| `"100"`    | `10000` | `"100.00"` |
| `"100.1"`  | `10010` | `"100.10"` |
| `"100.01"` | `10001` | `"100.01"` |

Dollars in, dollars out, cents inside. Cents never cross the tool boundary, so a client cannot confuse the two units.

## List tools (`list_*`)

One rule for all of them:

```
 filters are optional  +  at most 20 results  +  has_more  +  offset
```

| Input    | Type    | Required | Rules                    | Meaning                                |
|----------|---------|:--------:|--------------------------|----------------------------------------|
| `offset` | integer |    No    | 0 to 10000, default 0    | How many matching records to skip      |

- No filter: the first 20 records of the caller's nonprofit, in a fixed order.
- `has_more: true` means more records matched. Call again with `offset` increased by 20, or narrow the filter.
- The order is fixed and has a tie-breaker, so pages never overlap or skip a record.
- The limit of 20 is a server constant, not an input.

```
 page 1:  { "status": "PENDING" }                  -->  records 1-20,  has_more: true
 page 2:  { "status": "PENDING", "offset": 20 }    -->  records 21-25, has_more: false
```

## Output rules

- Every tool returns structured output matching its "Output" table (`INPUT-4`).
- Money out: a decimal USD string with exactly two decimals, for example `"300.10"`.
- A search with no matches returns an empty list, not an error.
- Timestamps: ISO 8601, UTC, millisecond precision, for example `2026-12-08T10:00:00.000Z`. Always made by the server.

## Request object

Every tool that returns a request returns this one shape (15 fields), built by a single formatter:

| Field            | Type           | Notes                                          |
|------------------|----------------|------------------------------------------------|
| `id`             | string         | Made by the server                             |
| `status`         | string         | `PENDING`, `APPROVED`, `REJECTED` or `PAID`    |
| `participant_id` | string         |                                                |
| `participant_name` | string       | Looked up from the participant, not stored on the request |
| `fund_id`        | string         |                                                |
| `fund_name`      | string         | Looked up from the fund, not stored on the request |
| `purpose`        | string         |                                                |
| `amount`         | string         | Dollars, for example `"300.00"`                |
| `created_by`     | string         | Staff id                                       |
| `created_at`     | string         | UTC timestamp                                  |
| `decided_by`     | string or null | Set on approve or reject                       |
| `decided_at`     | string or null | Set on approve or reject                       |
| `paid_by`        | string or null | Set on pay                                     |
| `paid_at`        | string or null | Set on pay                                     |
| `rejection_reason` | string or null | Set on reject, only if a reason was given    |

```json
{
  "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47",
  "status": "PENDING",
  "participant_id": "a_participant_1",
  "participant_name": "Ramesh Kumar",
  "fund_id": "a_fund_1",
  "fund_name": "Housing Assistance Grant",
  "purpose": "Rent for March",
  "amount": "300.00",
  "created_by": "a_caseworker_1",
  "created_at": "2026-12-08T10:00:00.000Z",
  "decided_by": null, "decided_at": null,
  "paid_by": null, "paid_at": null,
  "rejection_reason": null
}
```

## Fund summary object

Every tool that returns a fund's money returns this shape. All amounts are dollar strings.

| Field        | Type   | Meaning                                        |
|--------------|--------|------------------------------------------------|
| `id`         | string |                                                |
| `name`       | string |                                                |
| `allocation` | string | Total granted to the fund. Fixed.              |
| `committed`  | string | Approved, not yet paid                         |
| `paid`       | string | Paid                                           |
| `available`  | string | `allocation - committed - paid`                |

```json
{ "id": "a_fund_1", "name": "Housing Assistance Grant", "allocation": "10000.00", "committed": "300.00", "paid": "0.00", "available": "9700.00" }
```

## Errors

One shape for every error, returned as a tool result with `isError: true`:

```json
{ "status": 403, "code": "FORBIDDEN", "message": "case_worker may not call approve_request" }
```

Codes and their meaning: see `requirements.md` → Error codes.

Tool files list only the errors beyond steps 1 to 3.

**How every error gets this shape**

```
 error in step 1, 2 or 3      -->  the middleware returns the structured error
 business error in tool logic -->  the tool wrapper catches it and RETURNS the structured error
 anything unexpected (a bug)  -->  the tool wrapper returns 500 INTERNAL_ERROR
```

- A business error is never thrown past the tool wrapper. If it were, the SDK would replace it with a plain-text error and `status` and `code` would be lost.
- `INTERNAL_ERROR` carries no internal detail. The real error is logged to stderr.
- In every case the transaction is rolled back, so business state is unchanged (`SYS-1`, `SYS-7`).

---

## Implementation notes

| Item        | Choice                                                                 |
|-------------|------------------------------------------------------------------------|
| Language    | TypeScript                                                             |
| MCP SDK     | `@modelcontextprotocol/server` 2.5.0, pinned exactly                   |
| Schemas     | Zod 4, `z.strictObject`; the advertised JSON Schema is generated from it |
| Middleware  | `server.server.use('tools/call', ...)`, which runs before the SDK's own argument validation |

The SDK marks this middleware API as experimental, which is one reason the version is pinned exactly.

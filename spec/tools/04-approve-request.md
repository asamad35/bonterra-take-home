# Tool 4: `approve_request`

Approve a `PENDING` request. The full amount is reserved against its fund.

| | |
|---|---|
| **Who can call** | program manager |
| **Changes data** | Yes: request status and the fund's `committed` total, together |
| **Requirements** | `ROLE-3` `REQ-2` `REQ-4` `FUND-3` `FUND-6` `FUND-7` `TENANT-2` `RETRY-3` `RETRY-4` `SYS-1` (plus the common pipeline) |

Common rules (pipeline, errors, money, request and fund summary objects): see `00-common.md`.

---

## Description (shown to the AI client)

> Approve a PENDING assistance request in your nonprofit. The full requested amount is reserved from the request's fund. Fails if the fund does not have enough available money, or if the request is not PENDING. Returns the approved request and the fund's totals after the approval.

---

## Input

| Field        | Type   | Required | Rules              | Example                                  |
|--------------|--------|:--------:|--------------------|------------------------------------------|
| `request_id` | string |   Yes    | 1 to 64 characters | `"3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47"` |

There is no amount input: approval always reserves the full requested amount.

## Output

| Field     | Type                | Meaning                               |
|-----------|---------------------|---------------------------------------|
| `request` | request object      | The request, now `APPROVED`           |
| `fund`    | fund summary object | The fund's totals after the approval  |

---

## Tool logic

All steps run in one `BEGIN IMMEDIATE` transaction.

```
 1. request in caller's nonprofit?        -- no -->  404 NOT_FOUND
        v
 2. status is PENDING?                    -- no -->  409 INVALID_STATE (current_status)
        v
 3. reserve, only if there is enough money:
      UPDATE funds SET committed_cents = committed_cents + amount
       WHERE id = fund AND nonprofit_id = caller's nonprofit
         AND allocation_cents - committed_cents - paid_cents >= amount
                                          -- 0 rows -->  422 INSUFFICIENT_FUNDS
        v
 4. UPDATE requests SET status = 'APPROVED', decided_by = caller, decided_at = now
       WHERE id = request AND status = 'PENDING'
        v
    COMMIT, return request + fund
```

- Steps 3 and 4 happen together or not at all. Any failure rolls back.
- Two approvals can never run at the same time against the same data: the second waits for the first to commit, then sees the reduced balance. See `database/00-connection-setup.md`.

---

## Examples

Caller: `a_manager_1` (nonprofit A).

**1. Approve a $300.00 request on a $10,000.00 fund**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output
{
  "request": {
    "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47",
    "status": "APPROVED",
    "participant_id": "a_participant_1",
    "participant_name": "Ramesh Kumar",
    "fund_id": "a_fund_1",
    "fund_name": "Housing Assistance Grant",
    "purpose": "Rent for March",
    "amount": "300.00",
    "created_by": "a_caseworker_1",
    "created_at": "2026-12-08T10:00:00.000Z",
    "decided_by": "a_manager_1",
    "decided_at": "2026-12-08T10:05:00.000Z",
    "paid_by": null, "paid_at": null,
    "rejection_reason": null
  },
  "fund": {
    "id": "a_fund_1",
    "name": "Housing Assistance Grant",
    "allocation": "10000.00",
    "committed": "300.00",
    "paid": "0.00",
    "available": "9700.00"
  }
}
```

**2. Repeat the same call**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output: nothing is reserved a second time
{
  "status": 409,
  "code": "INVALID_STATE",
  "message": "Request is APPROVED, expected PENDING",
  "details": { "current_status": "APPROVED" }
}
```

**3. Not enough money (fund has $100.00 available, request is for $400.00)**

```json
// input
{ "request_id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f" }

// output: the request stays PENDING
{
  "status": 422,
  "code": "INSUFFICIENT_FUNDS",
  "message": "Fund has 100.00 available, request needs 400.00",
  "details": { "requested": "400.00", "available": "100.00" }
}
```

**4. Request of another nonprofit**

```json
// input: the id of a request that belongs to nonprofit B
{ "request_id": "b7e1c3a5-2d4f-4b6a-9c8e-1f3a5c7e9b2d" }

// output: nonprofit B's fund is untouched
{
  "status": 404,
  "code": "NOT_FOUND",
  "message": "Request not found"
}
```

**5. Wrong role (called by `a_caseworker_1`)**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output
{
  "status": 403,
  "code": "FORBIDDEN",
  "message": "case_worker may not call approve_request"
}
```

**6. Competing approvals**

`a_fund_2` has $500.00 available. Two pending requests of $400.00 each. `a_manager_1` and `a_manager_2` approve one each at the same moment.

| Caller        | Result                                                             |
|---------------|--------------------------------------------------------------------|
| first to run  | Success. Fund: `committed: "400.00"`, `available: "100.00"`        |
| second to run | 422 `INSUFFICIENT_FUNDS` (`requested: "400.00"`, `available: "100.00"`). Its request stays `PENDING` |

Never both succeed, and never a lock error.

---

## Errors beyond the common pipeline

| Status | Code                 | When                                              | Details returned         |
|:------:|----------------------|---------------------------------------------------|--------------------------|
| 404    | `NOT_FOUND`          | Request is not in the caller's nonprofit          |                          |
| 409    | `INVALID_STATE`      | Request is not `PENDING`                          | `current_status`         |
| 422    | `INSUFFICIENT_FUNDS` | Fund's available money is less than the amount    | `requested`, `available` |

After any error, the request and the fund are unchanged.

# Tool 6: `record_payment`

Record a simulated payment for an `APPROVED` request. The full amount moves from the fund's committed total to its paid total. Available money does not change.

| | |
|---|---|
| **Who can call** | finance |
| **Changes data** | Yes: request status and the fund's `committed` and `paid` totals, together |
| **Requirements** | `ROLE-4` `REQ-2` `REQ-4` `FUND-5` `FUND-7` `TENANT-2` `RETRY-3` `RETRY-4` `SYS-1` (plus the common pipeline) |

Common rules (pipeline, errors, money, request and fund summary objects): see `00-common.md`.

---

## Description (shown to the AI client)

> Record a payment for an APPROVED assistance request in your nonprofit. The payment is always for the full approved amount and can be recorded only once per request. This is a simulated payment: no real money is sent. Fails if the request is not APPROVED. Returns the paid request and the fund's totals after the payment.

---

## Input

| Field        | Type   | Required | Rules              | Example                                  |
|--------------|--------|:--------:|--------------------|------------------------------------------|
| `request_id` | string |   Yes    | 1 to 64 characters | `"3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47"` |

There is no amount input: payment is always for the full approved amount.

## Output

| Field     | Type                | Meaning                             |
|-----------|---------------------|-------------------------------------|
| `request` | request object      | The request, now `PAID`             |
| `fund`    | fund summary object | The fund's totals after the payment |

---

## Tool logic

All steps run in one `BEGIN IMMEDIATE` transaction.

```
 1. request in caller's nonprofit?        -- no -->  404 NOT_FOUND
        v
 2. status is APPROVED?                   -- no -->  409 INVALID_STATE (current_status)
        v
 3. UPDATE requests SET status = 'PAID', paid_by = caller, paid_at = now
       WHERE id = request AND status = 'APPROVED'
        v
 4. UPDATE funds
       SET committed_cents = committed_cents - amount,
           paid_cents      = paid_cents + amount
     WHERE id = fund
        v
    COMMIT, return request + fund
```

- Steps 3 and 4 happen together or not at all.
- A repeated call stops at step 2, because the request is already `PAID`. Money moves once.
- `INSUFFICIENT_FUNDS` cannot happen here: the money was reserved at approval.

---

## Examples

Caller: `a_finance_1` (nonprofit A). The request was approved in `04-approve-request.md`, example 1.

**1. Pay an approved $300.00 request**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output
{
  "request": {
    "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47",
    "status": "PAID",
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
    "paid_by": "a_finance_1",
    "paid_at": "2026-12-08T10:10:00.000Z",
    "rejection_reason": null
  },
  "fund": {
    "id": "a_fund_1",
    "name": "Housing Assistance Grant",
    "allocation": "10000.00",
    "committed": "0.00",
    "paid": "300.00",
    "available": "9700.00"
  }
}
```

Available was $9,700.00 before the payment and is $9,700.00 after it.

**2. Repeat the same call (payment retry)**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output: fund totals are unchanged, paid stays 300.00
{
  "status": 409,
  "code": "INVALID_STATE",
  "message": "Request is PAID, expected APPROVED",
  "details": { "current_status": "PAID" }
}
```

**3. Pay a request that is still pending**

```json
// input
{ "request_id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f" }

// output
{
  "status": 409,
  "code": "INVALID_STATE",
  "message": "Request is PENDING, expected APPROVED",
  "details": { "current_status": "PENDING" }
}
```

**4. Request of another nonprofit**

```json
// input
{ "request_id": "b7e1c3a5-2d4f-4b6a-9c8e-1f3a5c7e9b2d" }

// output
{
  "status": 404,
  "code": "NOT_FOUND",
  "message": "Request not found"
}
```

**5. Wrong role (called by `a_manager_1`)**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output
{
  "status": 403,
  "code": "FORBIDDEN",
  "message": "program_manager may not call record_payment"
}
```

---

## Errors beyond the common pipeline

| Status | Code            | When                                                              | Details returned |
|:------:|-----------------|-------------------------------------------------------------------|------------------|
| 404    | `NOT_FOUND`     | Request is not in the caller's nonprofit                          |                  |
| 409    | `INVALID_STATE` | Request is not `APPROVED` (still pending, rejected, or already paid) | `current_status` |

After any error, the request and the fund are unchanged.

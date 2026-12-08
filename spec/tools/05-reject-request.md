# Tool 5: `reject_request`

Reject a `PENDING` request, optionally with a reason. Fund totals do not change.

| | |
|---|---|
| **Who can call** | program manager |
| **Changes data** | Yes: request status only. The fund is not touched. |
| **Requirements** | `ROLE-3` `REQ-2` `REQ-4` `REQ-7` `FUND-4` `TENANT-2` `RETRY-3` `SYS-1` (plus the common pipeline) |

Common rules (pipeline, errors, request object): see `00-common.md`.

---

## Description (shown to the AI client)

> Reject a PENDING assistance request in your nonprofit. You may include a short `reason`. No money is affected. Fails if the request is not PENDING. Returns the rejected request.

---

## Input

| Field        | Type   | Required | Rules               | Example                                  |
|--------------|--------|:--------:|---------------------|------------------------------------------|
| `request_id` | string |   Yes    | 1 to 64 characters  | `"3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47"` |
| `reason`     | string |    No    | 1 to 500 characters | `"Outside this fund's purpose"`          |

## Output

| Field     | Type           | Meaning                      |
|-----------|----------------|------------------------------|
| `request` | request object | The request, now `REJECTED`  |

`request.rejection_reason` holds the reason, or `null` if none was given.

---

## Tool logic

One `BEGIN IMMEDIATE` transaction.

```
 1. request in caller's nonprofit?        -- no -->  404 NOT_FOUND
        v
 2. status is PENDING?                    -- no -->  409 INVALID_STATE (current_status)
        v
 3. UPDATE requests
       SET status = 'REJECTED', decided_by = caller, decided_at = now,
           rejection_reason = <reason or NULL>
     WHERE id = request AND status = 'PENDING'
        v
    COMMIT, return request
```

The `funds` table is not read or written.

---

## Examples

Caller: `a_manager_1` (nonprofit A).

**1. Reject with a reason**

```json
// input
{
  "request_id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f",
  "reason": "Outside this fund's purpose"
}

// output
{
  "request": {
    "id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f",
    "status": "REJECTED",
    "participant_id": "a_participant_2",
    "participant_name": "Alicia Brooks",
    "fund_id": "a_fund_2",
    "fund_name": "Transportation Fund",
    "purpose": "Bus passes",
    "amount": "400.00",
    "created_by": "a_caseworker_1",
    "created_at": "2026-12-08T10:00:00.000Z",
    "decided_by": "a_manager_1",
    "decided_at": "2026-12-08T10:06:00.000Z",
    "paid_by": null, "paid_at": null,
    "rejection_reason": "Outside this fund's purpose"
  }
}
```

**2. Reject without a reason**

```json
// input
{ "request_id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f" }

// output
{
  "request": { "id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f", "status": "REJECTED", "rejection_reason": null, "...": "other fields as in example 1" }
}
```

**3. Reject a request that is already approved**

```json
// input
{ "request_id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47" }

// output: the request stays APPROVED, its reservation stays in place
{
  "status": 409,
  "code": "INVALID_STATE",
  "message": "Request is APPROVED, expected PENDING",
  "details": { "current_status": "APPROVED" }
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

**5. Empty reason**

```json
// input
{ "request_id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f", "reason": "" }

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "reason: must be at least 1 character"
}
```

In every example, the fund's totals are the same before and after.

---

## Errors beyond the common pipeline

| Status | Code            | When                                      | Details returned |
|:------:|-----------------|-------------------------------------------|------------------|
| 404    | `NOT_FOUND`     | Request is not in the caller's nonprofit  |                  |
| 409    | `INVALID_STATE` | Request is not `PENDING`                  | `current_status` |

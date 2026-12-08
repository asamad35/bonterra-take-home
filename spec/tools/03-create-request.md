# Tool 3: `create_request`

Create an assistance request for a participant. It starts as `PENDING` and reserves no money.

| | |
|---|---|
| **Who can call** | case worker |
| **Changes data** | Yes: inserts one request. Fund totals do not change. |
| **Requirements** | `ROLE-2` `REQ-1` `REQ-4` `REQ-6` `FUND-2` `TENANT-2` `TENANT-3` `RETRY-1` `RETRY-2` `INPUT-1` `INPUT-5` (plus the common pipeline) |

Common rules (pipeline, errors, money, request object): see `00-common.md`.

---

## Description (shown to the AI client)

> Create an assistance request for a participant in your nonprofit. Get `participant_id` from `list_participants` and `fund_id` from `list_funds`. `amount` is in US dollars as a string, for example "300.00". Generate one unique `idempotency_key` per new request and send the same key again if you retry. The request starts as PENDING; no money is reserved until a program manager approves it.

---

## Input

| Field             | Type   | Required | Rules                                                        | Example            |
|-------------------|--------|:--------:|--------------------------------------------------------------|--------------------|
| `participant_id`  | string |   Yes    | 1 to 64 characters                                           | `"a_participant_1"`|
| `fund_id`         | string |   Yes    | 1 to 64 characters                                           | `"a_fund_1"`       |
| `amount`          | string |   Yes    | Dollars, greater than zero, at most 2 decimals, at most 9 digits before the point: `^\d{1,9}(\.\d{1,2})?$` | `"300.00"`  |
| `purpose`         | string |   Yes    | 1 to 200 characters                                          | `"Rent for March"` |
| `idempotency_key` | string |   Yes    | 8 to 64 characters                                           | a UUID             |

## Output

| Field     | Type           | Meaning                                                          |
|-----------|----------------|------------------------------------------------------------------|
| `request` | request object | The request, in its current state                                |
| `created` | boolean        | `true`: newly created. `false`: this key was used before; the existing request is returned |

On a retry (`created: false`) the request is returned as it is now, so its `status` may no longer be `PENDING`.

---

## Tool logic

All steps run in one `BEGIN IMMEDIATE` transaction.

```
 convert amount to cents              "300.00" -> 30000
        |
        v
 1. key already used in this nonprofit?
        |-- yes, same data        -->  return existing request, created: false
        |-- yes, different data   -->  409 IDEMPOTENCY_CONFLICT
        v  no
 2. participant in caller's nonprofit?   -- no -->  404 NOT_FOUND
        v
 3. fund in caller's nonprofit?          -- no -->  404 NOT_FOUND
        v
 4. amount <= fund allocation?           -- no -->  422 AMOUNT_EXCEEDS_ALLOCATION
        v
 5. INSERT request (status PENDING, created_by = caller)
        |
        v
    return request, created: true
```

- "Same data" = same participant, fund, amount (in cents) and purpose. `"300"` and `"300.00"` are the same amount.
- Step 4 compares against the fund's fixed **allocation**, not its available balance. Whether money is available is decided at approval.
- Any failure rolls back. Nothing is created.

---

## Examples

Caller: `a_caseworker_1` (nonprofit A). `a_fund_2` has an allocation of $500.00.

**1. Create a request**

```json
// input
{
  "participant_id": "a_participant_1",
  "fund_id": "a_fund_1",
  "amount": "300",
  "purpose": "Rent for March",
  "idempotency_key": "7c9e6679-7425-40de-944b-e07fc1f90ae7"
}

// output
{
  "request": {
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
  },
  "created": true
}
```

**2. Retry: same key, same data**

```json
// input: identical to example 1

// output: the same request, no second row
{
  "request": { "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47", "status": "PENDING", "amount": "300.00", "...": "same as example 1" },
  "created": false
}
```

**3. Same key, different data**

```json
// input: key from example 1, amount changed
{
  "participant_id": "a_participant_1",
  "fund_id": "a_fund_1",
  "amount": "500.00",
  "purpose": "Rent for March",
  "idempotency_key": "7c9e6679-7425-40de-944b-e07fc1f90ae7"
}

// output
{
  "status": 409,
  "code": "IDEMPOTENCY_CONFLICT",
  "message": "This idempotency_key was already used with different data"
}
```

**4. Fund of another nonprofit**

```json
// input
{
  "participant_id": "a_participant_1",
  "fund_id": "b_fund_1",
  "amount": "300.00",
  "purpose": "Rent for March",
  "idempotency_key": "0b1f7a52-3c44-4f0e-8a2b-9d6e1c5f7a30"
}

// output
{
  "status": 404,
  "code": "NOT_FOUND",
  "message": "Fund not found",
  "details": { "field": "fund_id" }
}
```

**5. Amount larger than the fund's allocation**

```json
// input
{
  "participant_id": "a_participant_1",
  "fund_id": "a_fund_2",
  "amount": "800.00",
  "purpose": "Bus passes",
  "idempotency_key": "5e8d2c11-9a67-4b3f-b1c0-2f4a6d8e0c92"
}

// output
{
  "status": 422,
  "code": "AMOUNT_EXCEEDS_ALLOCATION",
  "message": "Amount 800.00 is larger than the fund's allocation of 500.00",
  "details": { "allocation": "500.00" }
}
```

**6. Invalid amount**

```json
// input
{
  "participant_id": "a_participant_1",
  "fund_id": "a_fund_1",
  "amount": "10.999",
  "purpose": "Rent for March",
  "idempotency_key": "a3c5e7f9-1b2d-4e6f-8a0c-4d6f8b0a2c4e"
}

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "amount: must be a dollar amount with at most 2 decimals, for example \"300.00\""
}
```

The same error is returned for `"0"`, `"-5"`, `"abc"`, `"1000000000"` (more than 9 digits), a JSON number such as `300`, and an empty `purpose`.

**7. Wrong role (called by `a_manager_1`)**

```json
// input: identical to example 1

// output
{
  "status": 403,
  "code": "FORBIDDEN",
  "message": "program_manager may not call create_request"
}
```

After examples 2 to 7, no request is created and fund totals are unchanged.

---

## Errors beyond the common pipeline

| Status | Code                        | When                                                        | Details returned                    |
|:------:|-----------------------------|-------------------------------------------------------------|-------------------------------------|
| 404    | `NOT_FOUND`                 | Participant or fund is not in the caller's nonprofit        | which field: `participant_id` or `fund_id` |
| 409    | `IDEMPOTENCY_CONFLICT`      | `idempotency_key` was already used with different data      |                                     |
| 422    | `AMOUNT_EXCEEDS_ALLOCATION` | `amount` is larger than the fund's total allocation         | `allocation`, for example `"500.00"` |

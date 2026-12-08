# Tool 7: `get_request`

Get one request by id, with its current status.

| | |
|---|---|
| **Who can call** | all roles |
| **Changes data** | No |
| **Requirements** | `ROLE-1` `REQ-4` `REQ-5` `REQ-7` `TENANT-1` `TENANT-2` (plus the common pipeline) |

Common rules (pipeline, errors, request object): see `00-common.md`.

---

## Description (shown to the AI client)

> Get one assistance request in your nonprofit by its id. Returns its status, amount, purpose, the participant and fund (ids and names), and who created, decided and paid it.

---

## Input

| Field        | Type   | Required | Rules              | Example                                  |
|--------------|--------|:--------:|--------------------|------------------------------------------|
| `request_id` | string |   Yes    | 1 to 64 characters | `"3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47"` |

## Output

| Field     | Type           | Meaning                           |
|-----------|----------------|-----------------------------------|
| `request` | request object | The request, in its current state |

---

## Tool logic

```
 SELECT r.*, p.name AS participant_name, f.name AS fund_name
   FROM requests r
   JOIN participants p ON p.id = r.participant_id
   JOIN funds f        ON f.id = r.fund_id
  WHERE r.id = <request_id>
    AND r.nonprofit_id = <caller's nonprofit>

 no row  -->  404 NOT_FOUND
```

---

## Examples

Caller: `a_manager_1` (nonprofit A).

**1. Get an approved request**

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
  }
}
```

**2. Request of another nonprofit**

```json
// input: the id of a request that belongs to nonprofit B
{ "request_id": "b7e1c3a5-2d4f-4b6a-9c8e-1f3a5c7e9b2d" }

// output: same answer as for an id that does not exist at all
{
  "status": 404,
  "code": "NOT_FOUND",
  "message": "Request not found"
}
```

**3. Missing id**

```json
// input
{}

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "request_id: is required"
}
```

---

## Errors beyond the common pipeline

| Status | Code        | When                                     |
|:------:|-------------|------------------------------------------|
| 404    | `NOT_FOUND` | Request is not in the caller's nonprofit |

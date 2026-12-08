# Tool 8: `list_requests`

List requests in the caller's nonprofit, optionally filtered by status, fund or participant.

| | |
|---|---|
| **Who can call** | all roles |
| **Changes data** | No |
| **Requirements** | `ROLE-1` `REQ-5` `TENANT-1` (plus the common pipeline) |

Common rules (pipeline, errors, list rule, request object): see `00-common.md`.

---

## Description (shown to the AI client)

> List assistance requests in your nonprofit, newest first. Optionally filter by `status` (PENDING, APPROVED, REJECTED, PAID), `fund_id` or `participant_id`; filters can be combined. Returns up to 20. If `has_more` is true, call again with `offset` increased by 20 to see the next ones, or add a filter. Program managers typically list PENDING requests; finance staff list APPROVED requests.

---

## Input

| Field            | Type   | Required | Rules                                             | Example             |
|------------------|--------|:--------:|---------------------------------------------------|---------------------|
| `status`         | string |    No    | One of `PENDING`, `APPROVED`, `REJECTED`, `PAID`  | `"PENDING"`         |
| `fund_id`        | string |    No    | 1 to 64 characters                                | `"a_fund_1"`        |
| `participant_id` | string |    No    | 1 to 64 characters                                | `"a_participant_1"` |
| `offset`         | integer |   No    | 0 to 10000, default 0                             | `20`                |

Filters combine with AND. With no filter, all of the nonprofit's requests are listed.

## Output

| Field      | Type                     | Meaning                              |
|------------|--------------------------|--------------------------------------|
| `requests` | array of request objects | Up to 20 matches, newest first       |
| `has_more` | boolean                  | `true` if more than 20 matched       |

---

## Tool logic

```
 SELECT r.*, p.name AS participant_name, f.name AS fund_name
   FROM requests r
   JOIN participants p ON p.id = r.participant_id
   JOIN funds f        ON f.id = r.fund_id
  WHERE r.nonprofit_id = <caller's nonprofit>
    AND r.status = <status>                  (only if given)
    AND r.fund_id = <fund_id>                (only if given)
    AND r.participant_id = <participant_id>  (only if given)
  ORDER BY r.created_at DESC, r.id DESC
  LIMIT 21 OFFSET <offset>                   (one extra, to set has_more)

 return the first 20 + has_more
```

- The nonprofit condition is always applied, whatever the filters are.
- A `fund_id` or `participant_id` of another nonprofit simply matches nothing. It is not an error, and reveals nothing about that record.
- `id` is a tie-breaker so the order is the same on every call.

---

## Examples

Caller: `a_manager_1` (nonprofit A), which has three requests.

**1. Pending requests**

```json
// input
{ "status": "PENDING" }

// output
{
  "requests": [
    {
      "id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f",
      "status": "PENDING",
      "participant_id": "a_participant_2",
      "participant_name": "Alicia Brooks",
      "fund_id": "a_fund_2",
      "fund_name": "Transportation Fund",
      "purpose": "Bus passes",
      "amount": "400.00",
      "created_by": "a_caseworker_1",
      "created_at": "2026-12-08T10:20:00.000Z",
      "decided_by": null, "decided_at": null,
      "paid_by": null, "paid_at": null,
      "rejection_reason": null
    }
  ],
  "has_more": false
}
```

**2. Two filters together**

```json
// input
{ "status": "APPROVED", "fund_id": "a_fund_1" }

// output
{
  "requests": [
    { "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47", "status": "APPROVED", "participant_name": "Ramesh Kumar", "fund_name": "Housing Assistance Grant", "amount": "300.00", "...": "other request fields" }
  ],
  "has_more": false
}
```

**3. No filter: everything, newest first**

```json
// input
{}

// output
{
  "requests": [
    { "id": "c1a2e4f6-8b0d-4c2e-a4f6-8b0d2c4e6f80", "status": "REJECTED", "amount": "150.00", "created_at": "2026-12-08T10:30:00.000Z", "...": "other request fields" },
    { "id": "9d4b6f20-1c3e-4a5b-8d7f-0e2a4c6b8d1f", "status": "PENDING",  "amount": "400.00", "created_at": "2026-12-08T10:20:00.000Z", "...": "other request fields" },
    { "id": "3f2a9c1e-7b1d-4c58-9a0e-5d2f6c8b1a47", "status": "APPROVED", "amount": "300.00", "created_at": "2026-12-08T10:00:00.000Z", "...": "other request fields" }
  ],
  "has_more": false
}
```

**4. Second page (25 pending requests exist)**

```json
// input
{ "status": "PENDING", "offset": 20 }

// output: the 5 oldest pending requests
{
  "requests": [ { "...": "5 request objects" } ],
  "has_more": false
}
```

**5. Nothing matches**

```json
// input
{ "status": "PAID" }

// output
{ "requests": [], "has_more": false }
```

**6. Fund of another nonprofit used as a filter**

```json
// input
{ "fund_id": "b_fund_1" }

// output: an empty list, not an error
{ "requests": [], "has_more": false }
```

**7. Invalid status**

```json
// input
{ "status": "DONE" }

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "status: must be one of PENDING, APPROVED, REJECTED, PAID"
}
```

---

## Errors beyond the common pipeline

None.

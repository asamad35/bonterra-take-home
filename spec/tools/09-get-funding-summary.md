# Tool 9: `get_funding_summary`

Get one fund's money: allocation, committed, paid and available.

| | |
|---|---|
| **Who can call** | all roles |
| **Changes data** | No |
| **Requirements** | `ROLE-1` `FUND-1` `FUND-8` `TENANT-1` `TENANT-2` (plus the common pipeline) |

Common rules (pipeline, errors, money, fund summary object): see `00-common.md`.

---

## Description (shown to the AI client)

> Get the funding summary of one fund in your nonprofit: total allocation, committed (approved but not yet paid), paid, and available (what can still be approved). Amounts are in US dollars. Get `fund_id` from `list_funds`.

---

## Input

| Field     | Type   | Required | Rules              | Example      |
|-----------|--------|:--------:|--------------------|--------------|
| `fund_id` | string |   Yes    | 1 to 64 characters | `"a_fund_1"` |

## Output

| Field  | Type                | Meaning                    |
|--------|---------------------|----------------------------|
| `fund` | fund summary object | The fund's current totals  |

---

## Tool logic

```
 SELECT id, name, allocation_cents, committed_cents, paid_cents
   FROM funds
  WHERE id = <fund_id>
    AND nonprofit_id = <caller's nonprofit>

 no row  -->  404 NOT_FOUND

 available = allocation_cents - committed_cents - paid_cents
 format all four amounts as dollars
```

The totals are read from the fund row. They are kept equal to the fund's requests by the approval and payment transactions (`FUND-7`).

---

## Examples

Caller: `a_caseworker_1` (nonprofit A).

**1. A fund with one approved and some paid requests**

```json
// input
{ "fund_id": "a_fund_1" }

// output
{
  "fund": {
    "id": "a_fund_1",
    "name": "Housing Assistance Grant",
    "allocation": "10000.00",
    "committed": "300.00",
    "paid": "1200.00",
    "available": "8500.00"
  }
}
```

**2. The source document's example, step by step**

A $10,000.00 fund and one $300.00 request.

| After            | `committed` | `paid`     | `available`  |
|------------------|-------------|------------|--------------|
| Start            | `"0.00"`    | `"0.00"`   | `"10000.00"` |
| Request created  | `"0.00"`    | `"0.00"`   | `"10000.00"` |
| Request approved | `"300.00"`  | `"0.00"`   | `"9700.00"`  |
| Request paid     | `"0.00"`    | `"300.00"` | `"9700.00"`  |

**3. Fund of another nonprofit**

```json
// input
{ "fund_id": "b_fund_1" }

// output
{
  "status": 404,
  "code": "NOT_FOUND",
  "message": "Fund not found"
}
```

**4. Missing id**

```json
// input
{}

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "fund_id: is required"
}
```

---

## Errors beyond the common pipeline

| Status | Code        | When                                  |
|:------:|-------------|---------------------------------------|
| 404    | `NOT_FOUND` | Fund is not in the caller's nonprofit |

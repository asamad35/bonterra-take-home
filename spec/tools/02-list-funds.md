# Tool 2: `list_funds`

List funds in the caller's nonprofit, optionally filtered by name, to get the `fund_id` needed for a request.

| | |
|---|---|
| **Who can call** | all roles |
| **Changes data** | No |
| **Requirements** | `ROLE-1` `TENANT-1` `SYS-5` (plus the common pipeline) |

Common rules (pipeline, errors, list rule, input/output conventions): see `00-common.md`.

---

## Description (shown to the AI client)

> List funds in your nonprofit. Optionally pass `name` to keep only those whose name contains it. Returns up to 20, ordered by name. If `has_more` is true, call again with `offset` increased by 20, or pass a longer `name`. Use this to get a `fund_id` before creating a request. For a fund's money (allocation, committed, paid, available), call `get_funding_summary`.

---

## Input

| Field  | Type   | Required | Rules               | Example     |
|--------|--------|:--------:|---------------------|-------------|
| `name` | string |    No    | 1 to 100 characters | `"housing"` |
| `offset` | integer |  No    | 0 to 10000, default 0 | `20`        |

## Output

| Field          | Type    | Meaning                           |
|----------------|---------|-----------------------------------|
| `funds`        | array   | Up to 20 matches, ordered by name |
| `funds[].id`   | string  | Use as `fund_id`                  |
| `funds[].name` | string  | Fund's name                       |
| `has_more`     | boolean | `true` if more than 20 matched    |

Money is not returned here. That is the job of `get_funding_summary`.

---

## Tool logic

```
 SELECT id, name FROM funds
  WHERE nonprofit_id = <caller's nonprofit>
    AND instr(lower(name), lower(<name>)) > 0     (only if name is given)
  ORDER BY name, id
  LIMIT 21 OFFSET <offset>          (one extra, to set has_more)

 return the first 20 + has_more
```

`name` is matched as plain text: `%` and `_` have no special meaning. Matching ignores letter case for ASCII letters.

---

## Examples

Caller: `a_manager_1` (nonprofit A)

**1. No filter**

```json
// input
{}

// output
{
  "funds": [
    { "id": "a_fund_1", "name": "Housing Assistance Grant" },
    { "id": "a_fund_2", "name": "Transportation Fund" }
  ],
  "has_more": false
}
```

**2. Search by part of a name**

```json
// input
{ "name": "housing" }

// output
{
  "funds": [
    { "id": "a_fund_1", "name": "Housing Assistance Grant" }
  ],
  "has_more": false
}
```

**3. Fund of another nonprofit (Utilities Relief Fund is in nonprofit B)**

```json
// input
{ "name": "utilities" }

// output
{ "funds": [], "has_more": false }
```

**4. Empty filter**

```json
// input
{ "name": "" }

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "name: must be at least 1 character"
}
```

---

## Errors beyond the common pipeline

None.

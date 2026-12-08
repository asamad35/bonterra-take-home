# Tool 1: `list_participants`

List participants in the caller's nonprofit, optionally filtered by name, to get the `participant_id` needed for a request.

| | |
|---|---|
| **Who can call** | all roles |
| **Changes data** | No |
| **Requirements** | `ROLE-1` `TENANT-1` `SYS-5` (plus the common pipeline) |

Common rules (pipeline, errors, input/output conventions): see `00-common.md`.

---

## Description (shown to the AI client)

> List participants in your nonprofit. Optionally pass `name` to keep only those whose name contains it. Returns up to 20, ordered by name. Use this to get a `participant_id` before creating a request. If `has_more` is true, call again with `offset` increased by 20, or pass a longer `name`.

---

## Input

| Field  | Type   | Required | Rules               | Example    |
|--------|--------|:--------:|---------------------|------------|
| `name` | string |    No    | 1 to 100 characters | `"ramesh"` |
| `offset` | integer |  No    | 0 to 10000, default 0 | `20`       |

## Output

| Field                 | Type    | Meaning                           |
|-----------------------|---------|-----------------------------------|
| `participants`        | array   | Up to 20 matches, ordered by name |
| `participants[].id`   | string  | Use as `participant_id`           |
| `participants[].name` | string  | Participant's name                |
| `has_more`            | boolean | `true` if more than 20 matched    |

---

## Tool logic

```
 SELECT id, name FROM participants
  WHERE nonprofit_id = <caller's nonprofit>
    AND instr(lower(name), lower(<name>)) > 0     (only if name is given)
  ORDER BY name, id
  LIMIT 21 OFFSET <offset>          (one extra, to set has_more)

 return the first 20 + has_more
```

The limit of 20 is a server constant, not an input.

`name` is matched as plain text: `%` and `_` have no special meaning. Matching ignores letter case for ASCII letters.

---

## Examples

Caller: `a_caseworker_1` (nonprofit A)

**1. Search by part of a name**

```json
// input
{ "name": "ram" }

// output
{
  "participants": [
    { "id": "a_participant_1", "name": "Ramesh Kumar" }
  ],
  "has_more": false
}
```

**2. No filter**

```json
// input
{}

// output
{
  "participants": [
    { "id": "a_participant_2", "name": "Alicia Brooks" },
    { "id": "a_participant_1", "name": "Ramesh Kumar" }
  ],
  "has_more": false
}
```

**3. Participant of another nonprofit (Tom Nguyen is in nonprofit B)**

```json
// input
{ "name": "tom" }

// output
{ "participants": [], "has_more": false }
```

**4. Unknown field**

```json
// input
{ "name": "ram", "nonprofit_id": "nonprofit_b" }

// output
{
  "status": 400,
  "code": "VALIDATION_ERROR",
  "message": "input: Unrecognized key: \"nonprofit_id\""
}
```

---

## Errors beyond the common pipeline

None.

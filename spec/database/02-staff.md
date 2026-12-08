# Table 2: `staff`

Who can call the server. One row per staff member.

This is the table behind authentication: the caller's `STAFF_ID` is looked up here to get their role and nonprofit.

---

## Where it sits

```
 +--------------+          +-----------+
 |  nonprofits  | 1 ---- * |   staff   |
 +--------------+          +-----------+
                                 |
                                 | referenced by requests:
                                 | created_by, decided_by, paid_by
                                 v
                           +------------+
                           |  requests  |
                           +------------+
```

---

## How it is used

```
 STAFF_ID=a_manager_1        (set by the launcher)
        |
        v
 SELECT * FROM staff WHERE id = 'a_manager_1'
        |
        +-- no row  -->  UNAUTHENTICATED
        |
        v
 caller = { staffId: a_manager_1, role: program_manager, nonprofitId: nonprofit_a }
```

---

## Columns

| Column         | Type                          | Required | Example                |
|----------------|-------------------------------|:--------:|------------------------|
| `id`           | TEXT, primary key             |    ✔     | `a_manager_1`          |
| `nonprofit_id` | TEXT, FK → `nonprofits.id`    |    ✔     | `nonprofit_a`                 |
| `name`         | TEXT                          |    ✔     | `Priya Shah`           |
| `role`         | TEXT + CHECK (3 values)       |    ✔     | `program_manager`      |
| `created_at`   | TEXT (UTC timestamp)          |    ✔     | `2026-12-08T10:00:00.000Z` |

### `id`

- The fixture identity. The value of `STAFF_ID` must match it exactly, including letter case (surrounding whitespace is ignored).
- Stored on requests as `created_by`, `decided_by`, `paid_by`.

### `nonprofit_id`

- The tenant this staff member belongs to. Exactly one.
- This is the only source of the caller's nonprofit. Clients never send it.

### `name`

- Display label only. No business rule depends on it.

### `role`

- Decides what the caller may do. Exactly one per staff member.
- Allowed values, enforced by the database:

| Value             | Can do                          |
|-------------------|---------------------------------|
| `case_worker`     | read, create requests           |
| `program_manager` | read, approve / reject requests |
| `finance`         | read, record payments           |

```sql
role TEXT NOT NULL CHECK (role IN ('case_worker', 'program_manager', 'finance'))
```

SQLite has no enum type, so a CHECK constraint gives the same guarantee.

### `created_at`

- When the row was created. Set by the server.

---

## Seed data

| id               | nonprofit_id | name          | role              |
|------------------|--------------|---------------|-------------------|
| `a_caseworker_1` | `nonprofit_a`       | Maya Torres   | `case_worker`     |
| `a_manager_1`    | `nonprofit_a`       | Priya Shah    | `program_manager` |
| `a_manager_2`    | `nonprofit_a`       | Daniel Okafor | `program_manager` |
| `a_finance_1`    | `nonprofit_a`       | Lena Fischer  | `finance`         |
| `b_caseworker_1` | `nonprofit_b`       | Sam Rivera    | `case_worker`     |
| `b_manager_1`    | `nonprofit_b`       | Grace Kim     | `program_manager` |
| `b_finance_1`    | `nonprofit_b`       | Omar Haddad   | `finance`         |

`a_manager_2` exists so the competing-approvals scenario can use two different managers.

---

## Assumptions

- One staff member has exactly one role and belongs to exactly one nonprofit.
- Staff rows are created by the seed only. No tool creates or edits staff.

---

## Deliberately left out

| Column       | Why not                                               |
|--------------|-------------------------------------------------------|
| `email`      | Identity is `STAFF_ID`; email is never used           |
| `updated_at` | Staff rows are never updated in this exercise         |
| `is_active`  | No flow deactivates staff                             |
| `password`   | Fixture identities are trusted; no login flow         |

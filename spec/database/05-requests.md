# Table 5: `requests`

Assistance requests. One row per request: who needs how much, from which fund, and where it stands.

This is the only table that grows at runtime. Everything else comes from the seed.

---

## Where it sits

```
 +--------------+
 |  nonprofits  |----------------------+
 +--------------+                      |
                                       v
 +----------------+              +------------+              +---------+
 |  participants  | 1 -------- * |  requests  | * -------- 1 |  funds  |
 +----------------+              +------------+              +---------+
                                       ^
                                       |  created_by, decided_by, paid_by
                                 +-----------+
                                 |   staff   |
                                 +-----------+
```

---

## Life cycle

```
                approve                    pay
 [ PENDING ] --------------------> [ APPROVED ] --------------------> [ PAID ]
      |
      | reject
      v
 [ REJECTED ]
```

---

## Columns

### What the request is (never changes after creation)

| Column           | Type                         | Required | Example           |
|------------------|------------------------------|:--------:|-------------------|
| `id`             | TEXT, primary key            |    ✔     | UUID, made by the server |
| `nonprofit_id`   | TEXT, FK → `nonprofits.id`   |    ✔     | `nonprofit_a`     |
| `participant_id` | TEXT, FK → `participants.id` |    ✔     | `a_participant_1` |
| `fund_id`        | TEXT, FK → `funds.id`        |    ✔     | `a_fund_1`        |
| `purpose`        | TEXT                         |    ✔     | `Rent for March`  |
| `amount_cents`   | INTEGER, > 0                 |    ✔     | `30000`           |
| `idempotency_key`| TEXT                         |    ✔     | UUID, made by the client |

### Where it stands

| Column   | Type                    | Required | Example   |
|----------|-------------------------|:--------:|-----------|
| `status` | TEXT + CHECK (4 values) |    ✔     | `PENDING` |

Allowed values: `PENDING`, `APPROVED`, `REJECTED`, `PAID`.

### Who did what, and when

| Column       | Type                  | Filled on           |
|--------------|-----------------------|---------------------|
| `created_by` | TEXT, FK → `staff.id` | submit              |
| `created_at` | TEXT (UTC timestamp)  | submit              |
| `decided_by` | TEXT, FK → `staff.id` | approve or reject   |
| `decided_at` | TEXT (UTC timestamp)  | approve or reject   |
| `paid_by`    | TEXT, FK → `staff.id` | pay                 |
| `paid_at`    | TEXT (UTC timestamp)  | pay                 |
| `rejection_reason` | TEXT, 1 to 500 characters | reject, only if the manager gives one |

One request gets exactly one decision, so approve and reject share `decided_by` / `decided_at`. The `status` says which decision it was.

---

## One request over time

| After   | status     | created_by       | decided_by    | paid_by       |
|---------|------------|------------------|---------------|---------------|
| Submit  | `PENDING`  | `a_caseworker_1` | (empty)       | (empty)       |
| Approve | `APPROVED` | `a_caseworker_1` | `a_manager_1` | (empty)       |
| Pay     | `PAID`     | `a_caseworker_1` | `a_manager_1` | `a_finance_1` |

---

## Rules

### 1. Status changes only from the expected state

```sql
UPDATE requests
   SET status = 'APPROVED', decided_by = :staff_id, decided_at = :now
 WHERE id = :id
   AND nonprofit_id = :nonprofit_id
   AND status = 'PENDING';
-- 1 row changed  -->  proceed
-- 0 rows changed -->  nothing happens (wrong state, wrong nonprofit, or a retry)
```

The same pattern is used for reject (`PENDING` → `REJECTED`) and pay (`APPROVED` → `PAID`).

### 2. Status and fund totals change together

Approve and pay also update the fund's totals (see `04-funds.md`). Both updates run in one transaction: both happen or neither does.

### 3. No edits

After creation, the "what the request is" columns are never updated. There is no edit tool (`REQ-3`).

### 4. Participant and fund must belong to the request's nonprofit

Two layers:

| Layer    | What it does                                                              |
|----------|---------------------------------------------------------------------------|
| Server   | Looks up both inside the caller's nonprofit. Not found → `NOT_FOUND`, nothing created |
| Database | Refuses the row even if the server check has a bug                        |

```
 Plain foreign key:      "does fund b_fund_1 exist?"                      --> yes --> accepted  ✘
 Composite foreign key:  "does fund b_fund_1 exist IN nonprofit_a?"       --> no  --> rejected  ✔
```

```sql
FOREIGN KEY (fund_id, nonprofit_id)        REFERENCES funds (id, nonprofit_id),
FOREIGN KEY (participant_id, nonprofit_id) REFERENCES participants (id, nonprofit_id)
```

---

## Idempotency key

Stops the same submission from creating two requests.

```
 create(key = K1)
     |
     +-- K1 is new                      -->  create the request
     |
     +-- K1 exists, same data           -->  return the existing request, create nothing
     |
     +-- K1 exists, different data      -->  error: IDEMPOTENCY_CONFLICT, create nothing
```

- The client makes the key: one key per intended request, reused on retry.
- "Same data" means the same participant, fund, amount and purpose.
- Enforced by the database:

```sql
UNIQUE (nonprofit_id, idempotency_key)
```

Approve and pay do not need a key. They target an existing request `id`, and rule 1 makes a repeat harmless.

**Known limitation:** if a client sends a new key on retry, the server cannot tell it is a retry and a duplicate `PENDING` request is created. No money moves until a manager approves it.

---

## Database constraints

```sql
CHECK (amount_cents > 0),
CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'PAID')),
CHECK ((status = 'PENDING') = (decided_at IS NULL)),   -- decided fields set exactly when decided
CHECK ((status = 'PAID')    = (paid_at IS NOT NULL)),  -- paid fields set exactly when paid
CHECK (rejection_reason IS NULL OR status = 'REJECTED'), -- a reason exists only on a rejected request
UNIQUE (nonprofit_id, idempotency_key),
FOREIGN KEY (fund_id, nonprofit_id)        REFERENCES funds (id, nonprofit_id),
FOREIGN KEY (participant_id, nonprofit_id) REFERENCES participants (id, nonprofit_id)
```

Foreign keys are off by default in SQLite. Every connection must run `PRAGMA foreign_keys = ON`.

Index for listing and for the funds invariant check: `(fund_id, status)`.

---

## Seed data

None. Requests are created through the tools.

---

## Deliberately left out

| Item               | Why not                                                       |
|--------------------|---------------------------------------------------------------|
| `payments` table   | Payment is full-amount and happens once, so two columns are enough |
| `updated_at`       | `decided_at` and `paid_at` say what changed and when          |
| Edit history       | Requests cannot be edited                                     |

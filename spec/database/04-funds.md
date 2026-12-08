# Table 4: `funds`

Grant money. One row per fund, holding its fixed allocation and running totals.

---

## Where it sits

```
 +--------------+          +---------+          +------------+
 |  nonprofits  | 1 ---- * |  funds  | 1 ---- * |  requests  |
 +--------------+          +---------+          +------------+
                                          (requests.fund_id)
```

---

## Columns

| Column             | Type                       | Required | Example                    |
|--------------------|----------------------------|:--------:|----------------------------|
| `id`               | TEXT, primary key          |    ✔     | `a_fund_1`                 |
| `nonprofit_id`     | TEXT, FK → `nonprofits.id` |    ✔     | `nonprofit_a`              |
| `name`             | TEXT                       |    ✔     | `Housing Assistance Grant` |
| `allocation_cents` | INTEGER, > 0               |    ✔     | `1000000` (= $10,000.00)   |
| `committed_cents`  | INTEGER, ≥ 0, default 0    |    ✔     | `30000`                    |
| `paid_cents`       | INTEGER, ≥ 0, default 0    |    ✔     | `0`                        |
| `created_at`       | TEXT (UTC timestamp)       |    ✔     | `2026-12-08T10:00:00.000Z`     |

### `allocation_cents`

- Total money granted to the fund. Fixed. Never changes after seeding.

### `committed_cents`

- Money reserved by approved requests that are not yet paid.

### `paid_cents`

- Money recorded as paid.

### Available (not stored)

```
 available = allocation_cents - committed_cents - paid_cents
```

---

## Money in cents

All amounts are whole cents stored as integers, so arithmetic is exact (`INPUT-2`).

| Dollars    | Stored    |
|------------|-----------|
| $10,000.00 | `1000000` |
| $300.10    | `30010`   |
| $0.01      | `1`       |

---

## How the totals change

```
 +-------------+   approve   +-------------+     pay     +----------+
 |  AVAILABLE  | ----------> |  COMMITTED  | ----------> |   PAID   |
 +-------------+             +-------------+             +----------+
```

| Action         | `committed_cents` | `paid_cents` | Available |
|----------------|-------------------|--------------|-----------|
| Submit request | no change         | no change    | no change |
| Approve        | + amount          | no change    | − amount  |
| Reject         | no change         | no change    | no change |
| Pay            | − amount          | + amount     | no change |

Example: $1,000 fund, $300 request

| Step    | committed | paid  | available |
|---------|----------:|------:|----------:|
| Start   |         0 |     0 |    100000 |
| Submit  |         0 |     0 |    100000 |
| Approve |     30000 |     0 |     70000 |
| Pay     |         0 | 30000 |     70000 |

---

## Rules

1. **Totals change only together with the request status, in one transaction.** Both happen or neither does.
2. **Reserve only if there is enough money.** The check and the update are one statement:

```sql
UPDATE funds
   SET committed_cents = committed_cents + :amount
 WHERE id = :fund_id
   AND nonprofit_id = :nonprofit_id
   AND allocation_cents - committed_cents - paid_cents >= :amount;
-- 0 rows changed  -->  insufficient funds
```

3. **The database refuses an overspent fund**, even if the code has a bug:

```sql
CHECK (allocation_cents > 0),
CHECK (committed_cents >= 0),
CHECK (paid_cents >= 0),
CHECK (committed_cents + paid_cents <= allocation_cents)
```

4. **A fund can only be referenced together with its nonprofit.**

```sql
UNIQUE (id, nonprofit_id)   -- lets requests reference (fund_id, nonprofit_id) together
```

A request can then only point at a fund of its own nonprofit (see `05-requests.md`).

---

## Invariant (verified by tests)

The stored totals must always equal what the requests say:

```
 funds.committed_cents  ==  SUM(amount_cents) of this fund's APPROVED requests
 funds.paid_cents       ==  SUM(amount_cents) of this fund's PAID requests
```

---

## Seed data

| id         | nonprofit_id  | name                      | allocation |
|------------|---------------|---------------------------|-----------:|
| `a_fund_1` | `nonprofit_a` | Housing Assistance Grant  | $10,000.00 |
| `a_fund_2` | `nonprofit_a` | Transportation Fund       |    $500.00 |
| `b_fund_1` | `nonprofit_b` | Utilities Relief Fund     |  $8,000.00 |

`a_fund_2` is small on purpose, for insufficient-funds and competing-approval scenarios.

---

## Design decision: stored totals vs. derived

| Option                          | Chosen | Trade-off                                                  |
|---------------------------------|:------:|------------------------------------------------------------|
| Store totals on the fund row    |   ✔    | Fast reads, DB-level overspend guard; two writes per action |
| Derive with `SUM` over requests |        | Single source of truth; a query on every read              |

The cost of storing (totals drifting from requests) is covered by rule 1 and the invariant test.

---

## Deliberately left out

| Column            | Why not                                             |
|-------------------|-----------------------------------------------------|
| `available_cents` | Always computable from the other three; storing it adds a fourth number to keep in sync |
| `currency`        | Single currency (USD)                               |
| `updated_at`      | Not required by any rule                            |

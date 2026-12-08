# Table 1: `nonprofits`

The tenant table. One row per organization. Every other table points here.

Think of it as a "workspace": it does nothing on its own, it only marks who owns what.

---

## Where it sits

```
                    +--------------+
                    |  nonprofits  |
                    +--------------+
                           |
        +---------+--------+--------+-----------+
        |         |                 |           |
        v         v                 v           v
     staff   participants        funds      requests

     (each has a nonprofit_id pointing back here)
```

Created first, because the other four tables cannot exist without it.

---

## Columns

| Column       | Type                 | Required | Example                    |
|--------------|----------------------|:--------:|----------------------------|
| `id`         | TEXT, primary key    |    ✔     | `nonprofit_a`              |
| `name`       | TEXT                 |    ✔     | `Community Bridge`         |
| `created_at` | TEXT (UTC timestamp) |    ✔     | `2026-12-08T10:00:00.000Z` |

### `id`

- The tenant key. Stored as `nonprofit_id` on every other table.
- TEXT, not a number: seed data stays readable (`nonprofit_a`, `nonprofit_b`) in tests and demos.
- Never sent by the client. The server derives it from the caller's identity.

### `name`

- Human-readable label, shown in outputs such as funding summaries.
- No business rule depends on it.

### `created_at`

- When the row was created. Set by the server, never by the client.
- No business rule depends on it. Kept for traceability and consistency with the other tables.

---

## Seed data

| id            | name             |
|---------------|------------------|
| `nonprofit_a` | Community Bridge |
| `nonprofit_b` | Harbor Aid       |

---

## How it enforces isolation

```
 caller identity  -->  staff row  -->  nonprofit_id = nonprofit_a
                                            |
                                            v
                       every query:  WHERE nonprofit_id = 'nonprofit_a'
```

---

## Deliberately left out

| Column      | Why not                                   |
|-------------|-------------------------------------------|
| `currency`  | Single currency (USD) for this exercise   |
| `is_active` | No flow enables or disables a nonprofit   |

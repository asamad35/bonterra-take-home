# Database: connection setup and transactions

How the server opens the database and how it writes. These rules make the table constraints actually work and keep competing writes safe.

---

## Why this matters

Each staff identity runs its own server process. All processes share one SQLite file.

```
 server (STAFF_ID=a_manager_1) ---+
                                  |
 server (STAFF_ID=a_manager_2) ---+---->  data/app.db   (one file)
                                  |
 server (STAFF_ID=a_finance_1) ---+
```

SQLite allows only one writer at a time. Without the settings below, a second writer gets a technical `database is locked` error instead of a correct business answer.

---

## Settings, run on every connection

| Setting                        | What it does                                         | Without it                                  |
|--------------------------------|------------------------------------------------------|---------------------------------------------|
| `PRAGMA foreign_keys = ON`     | Turns on foreign key checks (off by default in SQLite) | Rows pointing at missing or other-nonprofit records are accepted |
| `PRAGMA journal_mode = WAL`    | Readers are not blocked while someone writes         | Summaries wait behind approvals             |
| `PRAGMA busy_timeout = 5000`   | A blocked writer waits up to 5 seconds for its turn  | A blocked writer fails immediately          |

---

## Timestamps

Every `*_at` column is TEXT holding ISO 8601 UTC with milliseconds, for example `2026-12-08T10:00:00.000Z`. The server writes it; clients never send one. The width is fixed, so sorting the text sorts by time.

---

## Transaction rule

Every action that writes (create, approve, reject, pay) runs inside one `BEGIN IMMEDIATE` transaction.

```
 BEGIN IMMEDIATE          <-- take the write turn first
   read what is needed    (request, fund)
   check                  (state, funds available)
   write                  (fund totals + request status)
 COMMIT                   <-- all of it, or ROLLBACK and none of it
```

- **IMMEDIATE:** the write turn is taken before reading, so two writers can never both read the same "before" state.
- **One transaction:** fund totals and request status change together or not at all.
- **Any failure rolls back:** invalid or unauthorized actions leave business state unchanged.

---

## Competing approvals: what happens

Fund has $500 available. Two managers approve $400 each at the same time.

```
 Manager 1: BEGIN IMMEDIATE        --> gets the write turn
 Manager 2: BEGIN IMMEDIATE        --> waits (busy_timeout)

 Manager 1: 500 >= 400 ?  yes      --> reserve 400, status APPROVED
 Manager 1: COMMIT                 --> releases the turn

 Manager 2: gets the write turn
 Manager 2: 100 >= 400 ?  no       --> ROLLBACK, INSUFFICIENT_FUNDS
```

Result: one approval succeeds, one fails with a business error, and the fund never goes below zero.

---

## Three layers against overspending

| Layer                    | Where                                | Catches                          |
|--------------------------|--------------------------------------|----------------------------------|
| 1. Write turn            | `BEGIN IMMEDIATE`                    | Two approvals interleaving       |
| 2. Conditional reserve   | `UPDATE funds ... WHERE available >= amount` | Not enough money          |
| 3. Table constraint      | `CHECK (committed + paid <= allocation)` | A bug in the code above      |

---

## Verified by tests

| Check                                                   | Proves                         |
|---------------------------------------------------------|--------------------------------|
| Insert a request with a non-existent `fund_id` directly | Foreign keys are on            |
| Two processes approve against the same small fund       | Exactly one succeeds; the other gets `INSUFFICIENT_FUNDS`, not a lock error |
| Fund totals equal the sum of its requests after every scenario | Totals and statuses never drift |

---

## Assumptions

- One machine, one SQLite file, a small number of concurrent staff.
- No connection pool, queue or server-side retry is needed at this scale.
- Production would use a client-server database with row-level locking (for example `SELECT ... FOR UPDATE` on the fund row); the transaction rule stays the same.

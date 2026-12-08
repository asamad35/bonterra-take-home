# Table 3: `participants`

The people who receive assistance. One row per participant.

Requests are always made for an existing participant. Participant intake is out of scope, so rows come from the seed only.

---

## Where it sits

```
 +--------------+          +----------------+          +------------+
 |  nonprofits  | 1 ---- * |  participants  | 1 ---- * |  requests  |
 +--------------+          +----------------+          +------------+
                                                 (requests.participant_id)
```

---

## How it is used

```
 Case worker: "find Ramesh"
        |
        v
 participant lookup  -->  WHERE nonprofit_id = caller's nonprofit
        |
        v
 a_participant_1  -->  used as participant_id when creating a request
```

---

## Columns

| Column         | Type                       | Required | Example                |
|----------------|----------------------------|:--------:|------------------------|
| `id`           | TEXT, primary key          |    ✔     | `a_participant_1`      |
| `nonprofit_id` | TEXT, FK → `nonprofits.id` |    ✔     | `nonprofit_a`          |
| `name`         | TEXT                       |    ✔     | `Ramesh Kumar`         |
| `created_at`   | TEXT (UTC timestamp)       |    ✔     | `2026-12-08T10:00:00.000Z` |

### `id`

- Stored on requests as `participant_id`.
- Readable in seed data so tests and demos can refer to it directly.

### `nonprofit_id`

- The nonprofit this participant belongs to. Exactly one.
- A request can only be created for a participant in the caller's own nonprofit.

### `name`

- Used by the participant lookup tool, so a case worker can find the right `id`.

### `created_at`

- When the row was created. Set by the server.

---

## Database constraints

```sql
UNIQUE (id, nonprofit_id)   -- lets requests reference (participant_id, nonprofit_id) together
```

A request can then only point at a participant of its own nonprofit (see `05-requests.md`).

---

## Seed data

| id                | nonprofit_id  | name          |
|-------------------|---------------|---------------|
| `a_participant_1` | `nonprofit_a` | Ramesh Kumar  |
| `a_participant_2` | `nonprofit_a` | Alicia Brooks |
| `b_participant_1` | `nonprofit_b` | Tom Nguyen    |
| `b_participant_2` | `nonprofit_b` | Fatima Noor   |

---

## Assumptions

- A participant belongs to exactly one nonprofit.
- No tool creates or edits participants.

---

## Deliberately left out

| Column                    | Why not                                             |
|---------------------------|-----------------------------------------------------|
| phone, address, birthdate | Not used by any requirement; avoid storing personal data without a need |
| `updated_at`              | Participant rows are never updated in this exercise |

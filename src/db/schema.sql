-- Community Bridge schema. Source: spec/database/01-nonprofits.md to 05-requests.md.
--
-- Rules that hold for every table:
--   * Every *_at column is TEXT holding ISO 8601 UTC with milliseconds, e.g. 2026-12-08T10:00:00.000Z.
--     The server writes it; clients never send one.
--   * Money is INTEGER cents.
--   * Foreign keys are enforced only on a connection that ran PRAGMA foreign_keys = ON
--     (src/db/connection.ts does this for every connection).
--   * "TEXT NOT NULL PRIMARY KEY": SQLite lets a TEXT primary key hold NULL unless NOT NULL is stated.

CREATE TABLE nonprofits (
  id         TEXT NOT NULL PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE staff (
  id           TEXT NOT NULL PRIMARY KEY,
  nonprofit_id TEXT NOT NULL REFERENCES nonprofits (id),
  name         TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('case_worker', 'program_manager', 'finance')),
  created_at   TEXT NOT NULL
);

CREATE TABLE participants (
  id           TEXT NOT NULL PRIMARY KEY,
  nonprofit_id TEXT NOT NULL REFERENCES nonprofits (id),
  name         TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (id, nonprofit_id)  -- lets requests reference (participant_id, nonprofit_id) together
);

CREATE TABLE funds (
  id               TEXT    NOT NULL PRIMARY KEY,
  nonprofit_id     TEXT    NOT NULL REFERENCES nonprofits (id),
  name             TEXT    NOT NULL,
  allocation_cents INTEGER NOT NULL,
  committed_cents  INTEGER NOT NULL DEFAULT 0,
  paid_cents       INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT    NOT NULL,
  CHECK (allocation_cents > 0),
  CHECK (committed_cents >= 0),
  CHECK (paid_cents >= 0),
  CHECK (committed_cents + paid_cents <= allocation_cents),
  UNIQUE (id, nonprofit_id)  -- lets requests reference (fund_id, nonprofit_id) together
);

CREATE TABLE requests (
  -- What the request is (never changes after creation)
  id               TEXT    NOT NULL PRIMARY KEY,
  nonprofit_id     TEXT    NOT NULL REFERENCES nonprofits (id),
  participant_id   TEXT    NOT NULL,
  fund_id          TEXT    NOT NULL,
  purpose          TEXT    NOT NULL,
  amount_cents     INTEGER NOT NULL,
  idempotency_key  TEXT    NOT NULL,
  -- Where it stands
  status           TEXT    NOT NULL,
  -- Who did what, and when
  created_by       TEXT    NOT NULL REFERENCES staff (id),
  created_at       TEXT    NOT NULL,
  decided_by       TEXT    REFERENCES staff (id),
  decided_at       TEXT,
  paid_by          TEXT    REFERENCES staff (id),
  paid_at          TEXT,
  rejection_reason TEXT,
  CHECK (amount_cents > 0),
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'PAID')),
  CHECK ((status = 'PENDING') = (decided_at IS NULL)),     -- decided fields set exactly when decided
  CHECK ((status = 'PAID')    = (paid_at IS NOT NULL)),    -- paid fields set exactly when paid
  CHECK (rejection_reason IS NULL OR status = 'REJECTED'), -- a reason exists only on a rejected request
  UNIQUE (nonprofit_id, idempotency_key),
  FOREIGN KEY (fund_id, nonprofit_id)        REFERENCES funds (id, nonprofit_id),
  FOREIGN KEY (participant_id, nonprofit_id) REFERENCES participants (id, nonprofit_id)
);

-- For listing and for the funds invariant check.
CREATE INDEX requests_fund_status ON requests (fund_id, status);

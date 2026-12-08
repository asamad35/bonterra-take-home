# Operations: setup, running, storage, logs

How the server is installed, reset, started and observed.

Requirements: `SYS-2` `SYS-3` `SYS-4` `SYS-6` `AUTH-1`

---

## Commands

| # | Command         | What it does                                                          | Who runs it            |
|---|-----------------|-----------------------------------------------------------------------|------------------------|
| 1 | `npm install`   | Installs the pinned dependencies                                      | You, once              |
| 2 | `npm run reset` | Deletes the database, recreates the schema, loads the seed data       | You, whenever a clean start is wanted |
| 3 | `npm test`      | Runs all automated tests                                              | You                    |
| 4 | `npm run demo`  | Runs the end-to-end demonstration through MCP                         | You                    |
| 5 | `npm start`     | Starts the MCP server on stdio                                        | An MCP client, from its configuration |

```
 npm install  -->  npm run reset  -->  npm test  -->  npm run demo
```

There is no build step.

---

## Storage (`SYS-2`)

| Item           | Value                                                                 |
|----------------|-----------------------------------------------------------------------|
| Database       | One SQLite file: `data/community-bridge.db`                           |
| Override       | Environment variable `DB_PATH` (used by tests to work on their own file) |
| Persistence    | Data stays in the file across server restarts                         |
| Shared by      | Every server process, whatever its `STAFF_ID`                         |

Connection settings and the transaction rule: see `database/00-connection-setup.md`.

---

## Reset is separate from startup (`SYS-3`)

```
 npm run reset                          npm start
 ---------------------------            ---------------------------
 delete database file                   open existing database file
 create schema                          never create, reset or seed
 load seed data
```

- **Repeatable:** running reset any number of times gives the same starting state: two nonprofits, each with staff, participants and funds, all fund totals at zero, no requests.
- **Startup with no database:** the server does not start. It prints this to stderr and exits with a non-zero code:

```
 Database not found at data/community-bridge.db
 Run "npm run reset" first to create the schema and seed data.
```

The server never creates an empty database on its own. An empty database has no staff, so every call would fail with `UNAUTHENTICATED` and hide the real cause.

---

## Identity configuration (`AUTH-1`)

The launcher sets `STAFF_ID`. One server process serves one staff member.

MCP client configuration:

```json
{
  "mcpServers": {
    "community-bridge": {
      "command": "npm",
      "args": ["start"],
      "env": { "STAFF_ID": "a_manager_1" }
    }
  }
}
```

Fixture identities: see `database/02-staff.md` → Seed data.

---

## Logs (`SYS-4`)

```
 stdout  -->  MCP protocol messages only
 stderr  -->  application logs
```

One line per tool call:

```
 2026-12-08T10:05:00.000Z  a_manager_1     approve_request  OK
 2026-12-08T10:05:02.000Z  a_manager_1     approve_request  409 INVALID_STATE
 2026-12-08T10:05:09.000Z  (unknown)       list_requests    401 UNAUTHENTICATED
```

| Logged                                   | Never logged                                  |
|------------------------------------------|-----------------------------------------------|
| time, staff id, tool name, outcome code  | request purpose, rejection reason, participant names |
| full error for `INTERNAL_ERROR`          |                                               |

Nothing is ever written to stdout by application code.

---

## Dependencies (`SYS-6`)

| Rule                 | How                                                   |
|----------------------|-------------------------------------------------------|
| Exact versions       | `package.json` uses exact versions, no `^` or `~`     |
| Locked tree          | `package-lock.json` is committed                      |
| Runtime version      | Node.js version stated in `package.json` (`engines`) and in the README |
| Documented           | The README lists each dependency and why it is used   |

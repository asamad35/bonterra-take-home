# Implementation plan

Ordered tasks with dependencies, completion criteria and verification gates, and how work delegated to AI coding agents is scoped and reviewed.

---

## Stack (pinned)

| Item          | Package                         | Version  |
|---------------|---------------------------------|----------|
| Runtime       | Node.js                         | 22       |
| Language      | `typescript`, run with `tsx`    | 7.0.2, 4.23.15 |
| MCP server    | `@modelcontextprotocol/server`  | 2.5.0    |
| MCP client (tests, demo) | `@modelcontextprotocol/client` | 2.5.0 |
| Schemas       | `zod`                           | 4.6.7    |
| Database      | `better-sqlite3`                | 13.2.0   |
| Tests         | `vitest`                        | 5.1.2    |

Facts about these versions that were checked by running code: see `sdk-notes.md`.

---

## Project layout

```
src/
  db/        schema.sql · connection.ts · reset.ts (schema + seed)
  core/      money.ts · errors.ts · identity.ts · format.ts (request and fund summary objects)
  tools/     one file per tool (9) · index.ts (the registry)
  mcp/       server.ts · pipeline.ts (middleware) · logging.ts
  demo.ts
tests/
  unit/        money, identity, database constraints
  acceptance/  one test per AC id, named with it
data/          the SQLite file (not committed)
```

Layers: `mcp` (thin door) → `tools` (logic) → `db`. Tool logic never imports from `mcp`.

---

## Task graph

```
                        ┌──> T3  read tools ────┐
 T0 ──> T1 ──> T2 ──────┼──> T4  write tools ───┼──> T6 ──> T7
                        └──> T5  MCP layer ─────┘
```

T3, T4 and T5 run in parallel, each in its own git worktree and branch. To make that safe, T2 creates `src/tools/index.ts` and all 9 tool files as stubs, plus the shared formatters. After T2, each parallel task only edits its own files.

---

## Tasks

| Task | What | Depends on | Reads (spec) | Builder | Gate |
|------|------|------------|--------------|---------|------|
| **T0** | Project skeleton: `package.json` with exact versions, lockfile, `tsconfig`, the 5 commands, `.gitignore` | | `operations.md`, `plan.md` | builder | `npm install` and `npm test` run cleanly; versions are exact (`SYS-6`) |
| **T1** | `schema.sql`, connection settings, reset + seed, startup check for a missing database | T0 | `database/*`, `operations.md` | builder | Unit tests: foreign keys are on; each `CHECK`, `UNIQUE` and composite foreign key rejects a bad row. `AC-23` |
| **T2** | Money conversion, error type and result shape, identity resolution, request and fund formatters, tool registry with 9 stubs | T1 | `tools/00-common.md`, `requirements.md`, `database/02-staff.md` | builder-critical | Unit tests: the money table in `AC-08` and `AC-21`; identity cases in `AC-18` |
| **T3** | Logic of the 5 read tools | T2 | `tools/01`, `02`, `07`, `08`, `09`, `00-common.md` | builder | `AC-15`, `AC-16`, `AC-26` |
| **T4** | Logic of the 4 write tools, each in one `BEGIN IMMEDIATE` transaction. **Acceptance tests are written and committed first, then the code.** | T2 | `tools/03`–`06`, `00-common.md`, `database/00`, `04`, `05` | builder-critical | `AC-02`, `03`, `04`, `06`–`13`, `17`, `21` |
| **T5** | MCP server, pipeline middleware, schema registration, error wrapper, stderr logging | T2 | `tools/00-common.md`, `sdk-notes.md`, `operations.md` | builder-critical | Through MCP, with stub tools where needed: `AC-18`, `19`, `20`, `24`, `25`; tool list is exactly 9 |
| **T6** | End-to-end and concurrency tests through MCP | T3, T4, T5 | `acceptance.md` | builder-critical | `AC-01`, `AC-05` (20 rounds), `AC-22`; the whole suite passes |
| **T7** | Demo script, README, requirement → code → test table, AI workflow notes, time and limitations | T6 | all | builder | `npm run demo` prints the full flow; every requirement row has a code location and a test |

A task is complete only when its gate passes **and** the reviewer reports no open finding.

---

## How work is delegated

| Role          | Model            | Does                                                        |
|---------------|------------------|-------------------------------------------------------------|
| Orchestrator  | Opus 5.5         | Hands out tasks, runs gates, merges. Writes no product code |
| builder       | Sonnet 5.5       | Tasks where the spec maps directly to code                  |
| builder-critical | Opus 5.5      | Tasks touching money, transactions, isolation or the MCP SDK |
| reviewer      | Opus 5.5, read-only | Compares each task's diff with the spec                  |

### Scoping rules

1. **One task per agent run.** The prompt names the task id and the spec files in its "Reads" column. Nothing else is in scope.
2. **The spec is read-only.** A hook blocks edits under `spec/`. If the spec is unclear or seems wrong, the agent stops and reports; it does not guess.
3. **Tests come from `acceptance.md`,** are named with the `AC` id, and assert on `status` and `code`, never on message text.
4. **No extra features.** Anything not required by an id in `requirements.md` is a finding.
5. **One commit per task,** message starting with the task id.

### Review after every task

The reviewer starts with a fresh context: the spec files and the diff, not the builder's conversation.

| Check | Question |
|-------|----------|
| Conformance | Does each changed file match its spec file? Where not? |
| Isolation   | Does every query that touches tenant data filter by the caller's nonprofit? |
| Money       | Is every amount an integer in cents inside the server? Any floating-point arithmetic? |
| Atomicity   | Does every write run in one `BEGIN IMMEDIATE` transaction that rolls back on any failure? |
| Errors      | Is every error returned in the one shape, and none thrown past the tool wrapper? |
| Protocol    | Is anything written to stdout by application code? |
| Scope       | Any tool, field or behaviour the spec does not ask for? Any change under `spec/`? |
| Tests       | Does each test check what the AC says, or only what the code happens to do? |

The reviewer reports findings; the builder fixes them; the reviewer checks again.

### What the human verifies personally

| Item | How |
|------|-----|
| Each gate | Run the commands myself; do not accept "tests pass" from an agent |
| Money conversion, transactions, pipeline, nonprofit filters | Read these files line by line |
| `AC-05` | Read the test to confirm it really uses two processes |
| Database state after the demo | Open the database and compare fund totals with the requests |

---

## Merge order after the parallel tasks

```
 T4 (money)  -->  T5 (pipeline)  -->  T3 (reads)
```

Each is merged only after its own gate and review. The full suite runs after every merge.

---

## Specification changes

The first commit of `spec/` is the initial specification. Any later change is made by the human and recorded in `spec/CHANGELOG.md` with its reason, before the code changes.

---

## Submission checklist

| Item | Produced by |
|------|-------------|
| Initial specification, plan, change log | `spec/`, git history |
| Working server, pinned dependencies, reset instructions | T0–T5 |
| Automated tests, at least one through MCP | T1–T6 |
| Explanation and proof of competing-approval handling | `database/00-connection-setup.md`, `AC-05`, README |
| Reproducible MCP client demonstration | T7 |
| Requirement → implementation → test mapping | T7 |
| Actual test results, including failed or unrun checks | T7 |
| Three AI workflow examples (specification, coding, verification) | Notes kept during the work, written up in T7 |
| Actual time spent, limitations, next priorities | T7 |

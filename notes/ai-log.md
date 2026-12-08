# AI log

Running log kept by the orchestrator (Claude Opus 5.5, this session) while building from `spec/`. It feeds the AI-workflow section of the README (T7). Times are local (IST, UTC+05:30); the run starts on 2026-12-08.

## Setup

| Time | Event |
|------|-------|
| 23:46 | Orchestrator starts. Reads `CLAUDE.md`, `spec/plan.md`, then all of `spec/` |
| 23:53:23 | Commit `723397f` "Initial specification" (`spec/`, `CLAUDE.md`, `.claude/`). `.claude/` had to be force-added: the user's global `~/.gitignore` ignores it |
| 23:55 | Hook check: an Edit of `spec/requirements.md` was refused by `.claude/hooks/protect-spec.mjs` ("Blocked: spec/requirements.md is part of the specification…"). The hook is active |
| 23:55 | Agent check: `builder`, `builder-critical` and `reviewer` are **not available** in this session ("Agent type 'builder' not found"). The session's agent list was fixed before `.claude/agents/` existed. Stand-ins, each given its agent file's instructions verbatim: builder → general-purpose on Sonnet 5.5; builder-critical → Opus 5.5 (`opus-high`); reviewer → Opus 5.5 (`opus-high`), read-only by instruction, checked with `git status` after each review |
| 23:56 | Environment: the default `node` is v24.15.0; the plan pins Node 22. Every command runs with nvm's v22.20.0 (npm 11.7.0) first on `PATH` |
| 23:58 | Checked before building: `npm start` prints npm's banner on stdout (spec question 2) |
| 00:41 | The `builder`, `builder-critical` and `reviewer` agent types became available in the session (after T0 and while T1 ran on the stand-in). From T2 on, tasks go to the real agents |
| 00:45 | User decision (asked to speed up): **overlap tasks**. The next task's builder starts as soon as the previous task's gate passes, while that task's review runs. Not approved: orchestrator-checked fixes, or T7 alongside T6 |
| 00:50 | User: "I want everything under 1 hr". Orchestrator reply: under 1 h in total is impossible (already ~1 h in); aiming for ~1 more hour. All four offered speed-ups applied (T6 tests written early, T7 alongside T6, orchestrator checks small fixes, reviewer reuses the orchestrator's gate run) plus: T3–T7 run in parallel against an interface contract written by the orchestrator (`.superpowers/sdd/plan/contract.md`) as soon as T2's code lands; T2 split into code (phase A) and unit tests (phase B) |
| 00:52 | User: skip full test suites per task; run the full suite once at the end and fix then. Builders run only their own tests; reviews run in parallel and no longer block the next task |
| 00:52 | User: use Sonnet where possible. All builds, fixes and reviews from now on run on Sonnet (agent model override), except T2 phase A, already running on Opus as the interface backbone |
| 00:52 | User: "Use opus where required". Final split: Opus for builder-critical work (T2, T4 money and transactions, T5 MCP SDK pipeline, T6 concurrency and end-to-end) and for those tasks' reviews; Sonnet for T1, T3 and T7 reviews and the T3 and T7 builds |

Keeping `spec/` unchanged: the hook covers Edit and Write in the main checkout only (not Bash, not worktree copies). After every task the orchestrator runs `git diff --stat 723397f -- spec/` on the task's branch.

## Tasks

| Task | Agent (model) | Start | End | Commits | Gate | Review |
|------|---------------|-------|-----|---------|------|--------|
| T0 | builder stand-in (Sonnet 5.5) | 23:57 | 00:28 | `9b46928` | Pass: `npm install` exit 0, `npm test` 3/3, 9/9 versions exact, fresh clone stays clean | 1 must fix + 1 should fix, fixed in round 1; 2 points settled by ruling (questions 11, 12); re-review clean |
| T1 | builder stand-in (Sonnet 5.5) | 00:28 | 01:00 | `51183b2` | Pass (orchestrator): T1's 4 test files, 129/129, exit 0; `tsc --noEmit` clean | Reviewer (Sonnet): no must fix; 1 should fix (a failed reset leaves an empty database that the startup check accepts) → fix round A (builder, Sonnet): `T1: fix review findings` (`f4ce0bf`), re-review resolved; notes settled by questions 14, 15 |
| T2 | builder-critical (Opus 5.5), real agent | 00:51 | 01:04 | `9612143` code, `7ae5585` unit tests | Pass (orchestrator): money + identity, 2 files, 36/36, exit 0; `tsc --noEmit` clean | Reviewer (Opus): no must fix; 1 should fix (`toErrorBody` passes an `INTERNAL_ERROR` ToolError's own message to the client, against SYS-7) → end fix round; notes: `errorResult` should take the status from the code, the amount message wording differs from `03-create-request.md` → fix round A (builder, Sonnet): `T2: fix review findings` (`46b6b5f`), re-review resolved; flaky AC-08 timeout → `T2: fix flaky money test timeout` (`ddf850e`); two commits → question 17; a call with no `arguments` → question 16, sent to T5 |
| T4 | builder-critical (Opus 5.5), own worktree and branch | 01:01 | 01:12 | `90dafa1` tests (34 failing on the stubs, as planned), `4ebdcfd` code; on main as `702119b`, `5c87307` | Pass (orchestrator, in its worktree): its 14 test files, 50/50, exit 0; `tsc --noEmit` clean; `spec/` unchanged | Reviewer (Opus): no must fix; 3 should fix (no test proves a failed write rolls back; money arithmetic in SQL runs on REAL because better-sqlite3 binds numbers as doubles; four AC clauses checked with SQL instead of the read tools) → sent back to the T4 builder 01:20; fixed in `a28c738` (on main `c4fdc95`): orchestrator gate 15 files, 52/52, exit 0; builder showed the new rollback test fails without the transaction; scoped re-review (Opus): all 3 resolved, 2 notes (SYS-1 test name → question 27; `CAST` would drop a fraction silently, unreachable because amounts come from `toCents`) |
| T3 | builder (Sonnet 5.5), own worktree and branch | 01:01 | 01:13 | `397fbcb`; on main as `6b225e1` | Pass (orchestrator, in its worktree): its 4 test files, 72/72, exit 0; `tsc --noEmit` clean; `spec/` unchanged | Reviewer (Sonnet): no must fix, no should fix; 5 notes (one AC-15 assertion only checks the test's own constants; ids trimmed and byte-wise name order → questions 24, 25; a repeated message; no name+offset test; offset paging can repeat a row when a request is created between pages → README limitations) |
| T5 | builder-critical (Opus 5.5), own worktree and branch | 01:01 | 01:17 | `8d7b385`; on main as `4c85e45` | Pass (orchestrator, in its worktree): AC-18, 19, 20, 24, 25 (5 files), 21/21, exit 0; `tsc --noEmit` clean; `spec/` unchanged | Reviewer (Opus): no must fix; 1 should fix (`arguments: null` was treated like a missing `arguments`, so it passed instead of giving 400) → sent back to the T5 builder 01:30; fixed in `63b4536` (on main `6658eaf`): orchestrator gate 5 files, 22/22, exit 0; the builder showed the new test fails without the fix; scoped re-review (Opus): resolved, nothing new; notes: a protocol-level bad field (for example `params.task: 5`) gives 500, not 400 → README limitations; `toErrorBody` leak already fixed in fix round A; AC-20 rows 1–3 run only on the stub server → added to T6; both of the builder's readings accepted (questions 20, 21) |
| T6 | builder-critical (Opus 5.5), own worktree and branch | 01:01 | 01:23 | `5b2be04` tests written 01:17 before the code existed; rebased onto main as `54f36ae`, run at 01:20–01:23 with no change needed; on main as `c929de0` | Pass (orchestrator, in its worktree): `npx vitest run tests/acceptance/*.e2e.test.ts`, 9 files, 35/35, exit 0, 68.62 s (under load); `tsc --noEmit` clean; `spec/` unchanged. Builder: AC-05 alone 20/20 rounds in 17.61 s | Reviewer (Opus): 1 must fix (gate incomplete: the whole suite had not been run; an orchestrator step, done at the end); 1 should fix (AC-05 only caught a DEFERRED transaction if the timing happened to overlap) → T6 builder 01:37: the test now holds `BEGIN IMMEDIATE` for 300 ms while both approvals are sent; notes: warm-up comment wrong, teardown leak on a failure path, AC-20 rows 1–3 on the real server (from the T5 review). Fixed in `132e066` (on main `729e37d`): e2e 9 files, 36/36; mutation runs: a deferred transaction fails 20/20 rounds, an unconditional reserve UPDATE fails 20/20 rounds; scoped re-review (Opus): all resolved, nothing new (lock-holding logic cannot deadlock; one theoretical gap: a throwing `ROLLBACK` would skip `close()`); the must fix closed by the orchestrator's three `npm test` runs on `729e37d` (42 files, 387/387 each) |
| T7 | builder (Sonnet 5.5), own worktree and branch | 01:01 | 02:16 | `51bc2d7` draft 01:17; real demo run and README 01:20–01:35 (`74c7a10`); final pass 01:51–02:07 with the review fixes and the real suite output, one commit `ebd5ed2`, fast-forwarded onto main | Pass (orchestrator, on main `ebd5ed2`): `npm run reset` exit 0; `npm run demo` exit 0, 108 stdout lines, empty stderr, "all 47 checks passed" (a reject step was added); `tsc --noEmit` clean; no `[[FILL` left; no absolute paths in the README; `spec/` unchanged | Reviewer (Sonnet): 1 must fix (limitations missed the protocol-field 500); 6 should fix (demo had no reject step; mistakes list out of date; FUND-2 wording; spec timing; flaky-run count; notes links need the notes commit); notes (refresh commit ids, add the hand test, demo close check) → final pass by the T7 builder; scoped re-review (Sonnet): all findings resolved except the notes links, which the notes commit closes; 3 notes (two README wording points about the final runs → `T7: fix review findings` `c411593`, 02:16, fast-forwarded onto main; this row was stale and is now updated) |

## Merges onto main

Each branch was put on main by cherry-picking its commits (the same result as rebase and fast-forward, without touching the branch the reviewer was reading). Order T4, T5, T3, as asked.

| Time | Merged | main after | Check on main |
|------|--------|-----------|---------------|
| 01:15 | T4 (`702119b`, `5c87307`) | `5c87307` | T4's 14 files + T2's 2 unit files: 16 files, 86/86, exit 0; `tsc --noEmit` clean |
| 01:18 | T5 (`4c85e45`), then T3 (`6b225e1`) | `6b225e1` | `npx vitest run` (every test on main at that point): 30 files, 311/311, exit 0, 10.11 s; `tsc --noEmit` clean |
| 01:23 | Fix round A: `T1: fix review findings` (`f4ce0bf`), `T2: fix review findings` (`46b6b5f`) | `46b6b5f` | Its own gate in its worktree: 5 files, 84/84, exit 0. Scoped re-review (Opus, the T2 reviewer): all 4 findings resolved, nothing broken, 2 notes (an `INTERNAL_ERROR` body built by hand would keep its message, no caller does; the `SYS-7` block in `tests/unit/errors.test.ts` checks what AC-25 asks, so it should carry AC-25). On main, `npx vitest run`: **1 failed**, 347 passed (32 files, 24.24 s, run while T6's end-to-end tests ran in parallel); the next run: 32 files, 348/348, exit 0, 13.27 s. The failing test was not captured; reproduction runs below. `tsc --noEmit` clean |
| 01:25 | Reproduction: `npx vitest run` four times on main | `46b6b5f` | Runs 1, 3, 4: 32 files, 348/348, exit 0. Run 2: **1 failed**: `tests/unit/money.test.ts:74` "AC-08: cents → dollars → cents is exact for every value from 0 to 100000 cents…", `TestTimeoutError: Test timed out in 5000ms` (a 100,001-value loop, slow under CPU load). Sent to the fix-round builder: an explicit 60 s timeout on that test |
| 01:27 | T6 (`c929de0`), then the T4 fix round (`c4fdc95`) | `c4fdc95` | Gates run in their worktrees (above); full suite on main at the end |
| 01:28 | `T2: fix flaky money test timeout` (`ddf850e`) | `ddf850e` | `tests/unit/money.test.ts`: 21/21 |
| 01:32 | T5 fix round (`6658eaf`) | `6658eaf` | Its 5 files in its worktree: 22/22, exit 0 |
| 01:47 | T6 fix round (`729e37d`) | `729e37d` | Builder: e2e 9 files, 36/36; full suite below |
| 01:48 | Final full suite on main `729e37d` (T0–T6 and every review fix), `npm test` three times in a row | `729e37d` | Each run: 42 files, 387/387, exit 0 (35.79 s, 36.50 s, 35.86 s). `tsc --noEmit` exit 0. No server process left running |
| 02:09 | T7 (`ebd5ed2`, fast-forward), then `npm test` once more on the final code | `ebd5ed2` | 42 files, 387/387, exit 0, 96.42 s (slower: a reviewer was reading in parallel). No server process left running; `git status` clean |

## Hand test (orchestrator)

| Time | What | Result |
|------|------|--------|
| 01:38 | Claude Code CLI as the MCP client: `claude -p --mcp-config <4 servers> --strict-mcp-config` | The 4 servers started through the documented `npm --silent --prefix … start` command and connected (36 tools = 4 × 9). The prompt never ran: "OAuth session expired and could not be refreshed"; `claude auth status` shows `loggedIn: false`. Not something the orchestrator may fix (sign-in is the user's) |
| 01:40 | Same scenario as raw MCP JSON-RPC over stdio (throwaway Python client, no SDK), 5 server processes (3 roles in nonprofit A, a nonprofit B manager, no `STAFF_ID`), one fresh database | First run 20/22: the 2 misses were the orchestrator's script calling `get_funding_summary` without the required `fund_id` (the server's 400 was right). Corrected run: **24/24 as expected**, every process exits 0, 0 non-protocol stdout lines, one stderr log line per call, fund totals in SQLite equal the sums of the requests. Full transcript: `notes/hand-test.md` |
| 02:31 | Claude itself as the MCP client. The CLI is still signed out, so a second Claude Code session in the desktop app (`claude-sonnet-5-5`) did it: it loaded 5 servers (same callers and command as above, one fresh database) from an uncommitted project `.mcp.json`, and ran 27 steps through its own MCP tools | **26 of 27 steps as expected**, 0 unexpected, 28 calls to the server's tools. Step 12 (an amount as a JSON number) was not sent: the session inferred that its client would turn `300` into `"300"`; the raw run above covers it. The orchestrator paired every call with its result in the session's transcript, and checked SQLite: 4 requests in integer cents, fund totals MATCH. The orchestrator's first brief to the README builder miscounted ("26 scripted calls", really 25 sent plus 1 exploratory step). It caught this against the transcript and corrected the builder by message before the commit (`8c2c144`). Details: `notes/hand-test.md` |
| 02:50 | Review of the README commit `8c2c144` (reviewer, Sonnet), checked against the session's transcript and database | No must-fix; 4 should-fix. Two were overstatements: "succeeded from the tool descriptions alone" came from the orchestrator's own brief (the client said descriptions and schemas), and the builder turned the brief's "you learn it from the 403" into "it learned the role only from the 403" (the session's prompt had named each server's role). The other two were a sentence that had gone stale ("the only commit after it, `729e37d`") and a missing unrun-check bullet for part 2. Fixed in `a3b0b0e`; the scoped re-review found all 7 points resolved and raised 2 wording notes ("28 tool calls"; a 403 names the denied role, not the allowed ones). The builder applied the reviewer's own wording by amending, which gave `3851994`. The orchestrator checked that 2-line diff itself; there was no third review |

## When an agent's output was wrong

| # | Task | Agent | What was wrong | How it was caught | Fix |
|---|------|-------|----------------|-------------------|-----|
| 1 | T0 | builder (Sonnet 5.5) | Committed a `package-lock.json` that a fresh-clone `npm install` rewrites (adds `"hasInstallScript": true` for better-sqlite3). Its report said a fresh clone stayed clean: it had run `npm ci` first, which never rewrites the lockfile | Orchestrator's own gate run in a fresh clone showed ` M package-lock.json`; the reviewer confirmed it and found the cause (better-sqlite3 ships a `binding.gyp`) | Fix round 1 |
| 2 | T0 | builder (Sonnet 5.5) | `engines.node` `22.x` admits Node 22.0–22.11, but the locked vitest needs ≥ 22.12 | Reviewer, by reading the dependencies' own `engines` fields in the lockfile | Fix round 1 |
| 3 | T4 | builder-critical (Opus 5.5) | No test could fail if the write transactions were removed: every business error came before the first write | Reviewer (Opus), by checking which tests would still pass without `db.transaction(...)` | Sent back to the builder (fix round) |
| 4 | T4 | builder-critical (Opus 5.5) | Money arithmetic in SQL (`committed_cents + ?`) ran on REAL values, because better-sqlite3 binds JS numbers as doubles. Exact below 2^53, but against rule 5 | Reviewer (Opus), by reading better-sqlite3's native binding code; the orchestrator confirmed it (`SELECT typeof(1+?)` gives `real`) | Sent back to the builder: `CAST(? AS INTEGER)` |
| 5 | T7 | builder (Sonnet 5.5) | Reported the README as over an "about 3 pages" limit that no spec file sets | Orchestrator searched `spec/`, `CLAUDE.md` and the agent files: no such rule | Ruled: no length limit; cut repetition, keep the full requirement table |
| 6 | T2 | builder-critical (Opus 5.5) | The AC-08 round-trip test loops over 100,001 values under vitest's default 5 s timeout; under parallel load it timed out in 2 of 7 full runs on main (01:23, and the second of four reproduction runs at 01:25) | Orchestrator: a full run on main failed once, so it reran the suite four times and caught the failing test by name | Explicit timeout on that one test (fix round A builder) |
| 7 | T5 | builder-critical (Opus 5.5) | Implemented the orchestrator's ruling (a missing `arguments` counts as `{}`) with `?? {}`, which also turns `arguments: null` into `{}`, so invalid input passed | Reviewer (Opus), by reading the operator's semantics against ruling 16 and INPUT-3 | Sent back to the builder: `=== undefined` and a test |
| 8 | T6 | builder-critical (Opus 5.5) | AC-05 raced two processes but nothing forced the two transactions to overlap, so a DEFERRED-transaction regression could pass by timing luck; its evidence of overlap came from a diagnostic it had deleted | Reviewer (Opus), by tracing what SQLite does when a deferred read upgrades to a write | Test holds the write lock while both approvals queue; mutation runs prove the test now fails on both regressions |

## Open notes (reviewed, not changed)

None of these is a must fix or a should fix; each was judged low value or unreachable.

| From | Note |
|------|------|
| T3 review | `tests/acceptance/ac-15-read-all-roles.test.ts:111` asserts only the test's own constants; the real AC-15 checks are the lines after it and T6's MCP test |
| Fix round A re-review | The `SYS-7` block in `tests/unit/errors.test.ts` checks what AC-25 asks, so it could carry the AC-25 id; an `INTERNAL_ERROR` body built by hand and passed to `errorResult` would keep its message (no caller does this) |
| T4 re-review | `CAST(? AS INTEGER)` would silently drop a fraction; unreachable, because every amount comes from `toCents` or an INTEGER column |
| T5 review | A bad protocol-level field (not tool input, for example `params.task: 5`) gives 500 `INTERNAL_ERROR`, not 400; listed in the README limitations |
| T6 re-review | In AC-05, a `ROLLBACK` that throws would skip the test connection's `close()` |
| T7 commits | `ebd5ed2` and `c411593` carry `Co-Authored-By: Claude Sonnet 5.5` (the builder's own model), not the Opus line the orchestrator asked for |

## Totals

| | Time (IST) |
|---|---|
| Orchestrator start | 23:46 on 2026-12-08 |
| First commit `723397f` (specification) | 23:53:23 on 2026-12-08 |
| Last code commit `c411593` (`T7: fix review findings`) | 02:16:24 on 2026-12-09 (2 h 23 min 1 s after the first commit) |
| Notes commit `6d35ca8` | 02:19:57 on 2026-12-09 |
| Hand test with Claude as the client | 02:31:21 to 02:32:12 on 2026-12-09 (first to last tool call) |
| README commit `8c2c144` (`T7: hand test with Claude as the MCP client`) | 02:38:38 on 2026-12-09 (2 h 45 min 15 s after the first commit) |
| Review fixes `3851994` (`T7: fix review findings on the hand test`) | 02:56:12 on 2026-12-09 (3 h 2 min 49 s after the first commit) |
| Last notes commit | follows `3851994`; see `git log -1` |

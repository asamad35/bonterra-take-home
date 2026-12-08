# Community Bridge MCP server

A headless MCP server for emergency assistance funding. The specification in `spec/` is the source of truth; code is written from it, task by task.

## Where things are

| Need | Read |
|------|------|
| What the system must do | `spec/requirements.md` |
| Tables and constraints | `spec/database/` |
| Tools: inputs, outputs, errors | `spec/tools/` (start with `00-common.md`) |
| Expected outcomes (these become tests) | `spec/acceptance.md` |
| Tasks, order, gates | `spec/plan.md` |
| Checked facts about the SDK and libraries | `spec/sdk-notes.md` |
| Commands, storage, logs | `spec/operations.md` |

## Rules for every agent

1. **Never edit anything under `spec/`.** If the spec is unclear, contradictory or seems wrong, stop and report it. Do not guess and do not work around it.
2. **Work on one task from `spec/plan.md` at a time.** Read only the spec files listed for that task. Do not touch files that belong to another task.
3. **Build only what a requirement id asks for.** No extra tools, fields, options or features.
4. **Use the MCP SDK v2 packages** named in `spec/sdk-notes.md`. Do not import from `@modelcontextprotocol/sdk`. When unsure about an API, read the installed type definitions, not memory.
5. **Money is integer cents inside the server.** No floating-point arithmetic on money, anywhere.
6. **Every query on tenant data filters by the caller's nonprofit.**
7. **Every write runs in one `BEGIN IMMEDIATE` transaction** and rolls back on any failure.
8. **Business errors are returned in the one error shape, never thrown past the tool wrapper.**
9. **Never write to stdout from application code.** Logs go to stderr.
10. **Tests are written from `spec/acceptance.md`,** named with the `AC` id, and assert on `status` and `code`, not on message text.
11. **Do not say a gate passed unless you ran it.** Report the exact command and its real output, including failures.

## For the orchestrator

- Follow the task graph in `spec/plan.md`. T0, T1, T2 in order; then T3, T4, T5 in parallel, each in its own git worktree and branch; then T6, T7.
- Use `builder` or `builder-critical` as the plan says for each task.
- After each task: run the gate yourself, then send the diff to `reviewer`. A task is done only when the gate passes and the reviewer has no open finding.
- Merge the parallel branches in this order: T4, T5, T3. Run the full suite after each merge.
- One commit per task, message starting with the task id.
- Write no product code yourself.
- Keep a short running note of each time an agent's output was wrong and how it was caught. These notes feed the AI workflow section of the README.

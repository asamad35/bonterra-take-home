# Bonterra Take-Home: Problem Statement

## 1. In one line

A nonprofit tracks grant money in spreadsheets. Build a headless backend (an MCP server) that AI assistants can use, and that never miscounts money.

This is not a CRUD app. It is a small **ledger** with three guarantees that must be proven.

---

## 2. Big picture

```
 AI assistant / MCP client          MCP Server              Storage
 (NOT trusted)                      (all rules live here)   (local, persistent)

 +------------------+   tool call   +------------------+    +-----------+
 |  "approve req 7" | ------------> |  who is calling? | -> |  funds    |
 |                  |               |  are they allowed?|   |  requests |
 |                  | <------------ |  is there money? | <- |  staff    |
 +------------------+    result     +------------------+    +-----------+
```

The client can send anything. Only the server decides what is valid.

---

## 3. Who does what

```
 Case Worker ------ create request ------+
                                         |
 Program Manager -- approve / reject ----+----> MCP Server
                                         |
 Finance ---------- record payment ------+

 All three roles can READ requests, statuses and funding summaries
```

| Role            | Read | Create request | Approve / Reject | Record payment |
|-----------------|:----:|:--------------:|:----------------:|:--------------:|
| Case Worker     |  ✔   |       ✔        |        ✘         |       ✘        |
| Program Manager |  ✔   |       ✘        |        ✔         |       ✘        |
| Finance         |  ✔   |       ✘        |        ✘         |       ✔        |

Everything is scoped to the caller's **own nonprofit**.

---

## 4. Request life cycle

```
                approve                    pay
                (Program Manager)          (Finance)
 [ PENDING ] --------------------> [ APPROVED ] --------------------> [ PAID ]
      |
      | reject
      | (Program Manager)
      v
 [ REJECTED ]
```

- Only these three transitions are allowed.
- A request cannot be edited after submission.
- Payment is for the full approved amount and can succeed only once per request.

---

## 5. How money moves

```
 +-------------+   approve   +-------------+     pay     +----------+
 |  AVAILABLE  | ----------> |  COMMITTED  | ----------> |   PAID   |
 +-------------+             +-------------+             +----------+

 available = allocation - committed - paid
```

Example: $10,000 fund, $300 request

| Step           | Committed | Paid | Available |
|----------------|----------:|-----:|----------:|
| Start          |        $0 |   $0 |   $10,000 |
| Submit request |        $0 |   $0 |   $10,000 |
| Approve        |      $300 |   $0 |    $9,700 |
| Pay            |        $0 | $300 |    $9,700 |

- Submitting does **not** reserve money.
- Paying does **not** reduce available funding a second time; the amount only moves from committed to paid.
- Rejecting leaves funding unchanged.
- Amounts are positive, in USD, with exact cent-level arithmetic.

---

## 6. The real problem: three things to prevent

### 6.1 Overspending

```
 Available in fund: $500

 Manager A: approve $400 ---+
                            +---> only ONE succeeds
 Manager B: approve $400 ---+     the other gets "insufficient funds"
```

Approval and budget reservation must be atomic.

### 6.2 Duplicate financial effects

```
 pay(request 7) ----------> $300 moves from committed to paid
 pay(request 7)  (retry) -> money must NOT move again
```

AI clients retry. The same action arriving twice must have its effect only once.

### 6.3 Unauthorized access

```
 Nonprofit A staff ----> A's records     ✔
 Nonprofit A staff ----> B's records     ✘

 Case Worker ----------> approve         ✘
```

```
 Launch config (env)  --->  Server  --->  role + nonprofit
 "I am staff X"             resolves it itself
```

- Identity comes from launch configuration, never from tool arguments.
- Missing or unknown identity is rejected.
- Tool arguments, prompts and stored text can **never** grant extra permissions.

**Common rule:** an invalid or unauthorized action must leave business state unchanged.

---

## 7. Deliverables

```
 1. SPEC             2. MCP SERVER         3. TESTS + DEMO        4. AI USAGE
 (before coding) --> (built from spec) --> (verified vs spec) --> (3 examples)
```

| # | Deliverable | What it contains |
|---|-------------|------------------|
| 1 | Spec | Requirements with IDs, states, data model, MCP tools, permissions, acceptance criteria, task plan, production security (OAuth explained only), open questions |
| 2 | Server | Local stdio, persistent storage, seed data for 2 nonprofits, separate reset command, pinned dependencies, logs kept apart from protocol output |
| 3 | Tests | Transitions and calculations, insufficient funding, repeated approve/pay, role and cross-nonprofit checks, missing identity, invalid input, one end-to-end test through MCP, demo script |
| 4 | AI notes | One example each for spec, coding and debugging: the prompt, the AI's suggestion, and how it was independently verified |

Also: requirement ID -> code -> test mapping, actual time spent, known limitations.

---

## 8. Out of scope

UI · real payments · OAuth implementation · cloud deployment · LLM integration · MCP resources/prompts · partial payments · refunds · cancellations

---

## 9. Constraints to remember

- **Time box:** hard stop at 3 hours of active work.
- **Docs:** about 3 pages, excluding schemas, code and test output.
- **Save the spec first**, then log significant later changes with reasons.
- **Follow-up interview:** explain the spec, trace a requirement through code and tests, investigate a failure case, adapt to a small requirement change.

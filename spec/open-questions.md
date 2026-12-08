# Open questions

Things the source document does not settle. For each one we made an assumption so the work can proceed. If the business answers differently, the "Affects" column shows what to change.

| #  | Question for the business | Our assumption | Affects |
|----|---------------------------|----------------|---------|
| Q1 | Must a manager give a reason when rejecting a request? | A reason is optional. | `REQ-7`, `A9`, `reject_request`, `requests.rejection_reason` |
| Q2 | Should a request larger than its fund's total allocation be accepted? | No. It can never be approved, so it is refused at creation. | `REQ-6`, `A8`, `create_request` |
| Q3 | "All three roles can read records": does that include participants and funds, or only requests? | It includes participants and funds. | `ROLE-1`, `A7`, `list_participants`, `list_funds` |
| Q4 | Can a participant be served by more than one nonprofit? | No. If the same person is helped by two nonprofits, each has its own separate record. | `A2`, `participants` table |
| Q5 | Can a staff member hold more than one role, or work for more than one nonprofit? | No. One role, one nonprofit. | `A1`, `staff` table |
| Q6 | When an action is repeated on a request that already moved on (approve an approved request, pay a paid one), should the caller get an error or a success? | An error (`INVALID_STATE`) with the current status, because payment "can succeed only once per request". | `RETRY-3` |
| Q7 | Are two identical pending requests for the same participant, fund, amount and purpose valid? | Yes. Only the idempotency key identifies a retry; identical content is not treated as a duplicate. | `RETRY-1`, `A5` |
| Q8 | Can a fund's allocation change after it is set up (top-ups, reductions)? | No. It is fixed. | `FUND-1`, `funds` table |

---

## How an answer changes the system

```
 business answers a question
        |
        v
 update the assumption here and in requirements.md
        |
        v
 update the affected table / tool spec
        |
        v
 update code and tests, note the change in the change log
```

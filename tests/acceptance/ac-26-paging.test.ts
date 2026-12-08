import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/connection.js';
import { listFundsTool } from '../../src/tools/list-funds.js';
import { listParticipantsTool } from '../../src/tools/list-participants.js';
import { listRequestsTool } from '../../src/tools/list-requests.js';
import { createTestDatabase, type TestDatabase } from '../helpers/database.js';
import { callTool, insertRequests, type RequestSeed } from '../helpers/t3-read.js';

// AC-26 · Paging (REQ-5), spec/acceptance.md:
//   Given  25 PENDING requests exist in nonprofit A
//   When   list_requests is called with status: PENDING, then again with offset: 20
//   Then   page 1: 20 requests, has_more: true. Page 2: 5 requests, has_more: false.
//          The two pages share no id and together hold all 25, newest first.
//
// The paging rule is one rule for every list tool (spec/tools/00-common.md → List tools), so the last
// tests check list_participants and list_funds with the same edges (exactly 20 matches, then 21).

const CALLER = 'a_manager_1';
const minute = (n: number) => `2026-12-08T10:${String(n).padStart(2, '0')}:00.000Z`;

/** 25 PENDING requests of nonprofit A. `createdAt` says when each one was made. */
function pendingRequests(createdAt: (index: number) => string): RequestSeed[] {
  return Array.from({ length: 25 }, (_, i) => {
    const index = i + 1;
    return { id: `req-${String(index).padStart(2, '0')}`, status: 'PENDING', createdAt: createdAt(index) };
  });
}

/** Requests that a wrong filter or a missing nonprofit condition would let into the pages. */
function noise(): RequestSeed[] {
  return [
    // Newer than every pending request of A, but not PENDING.
    { id: 'noise-approved', status: 'APPROVED', createdAt: '2026-12-08T11:00:00.000Z' },
    { id: 'noise-rejected', status: 'REJECTED', createdAt: '2026-12-08T11:01:00.000Z' },
    // PENDING and newer, but in nonprofit B.
    { id: 'noise-b-1', nonprofitId: 'nonprofit_b', status: 'PENDING', createdAt: '2026-12-08T12:00:00.000Z' },
    { id: 'noise-b-2', nonprofitId: 'nonprofit_b', status: 'PENDING', createdAt: '2026-12-08T12:01:00.000Z' },
  ];
}

const idsOf = (page: { requests: Array<{ id: string }> }) => page.requests.map((r) => r.id);

describe('AC-26 · Paging', () => {
  let t: TestDatabase;

  beforeEach(() => {
    t = createTestDatabase();
  });

  afterEach(() => t.cleanup());

  it('list_requests: page 1 has 20 and has_more, page 2 has the other 5; no id twice; all 25, newest first', () => {
    // The creation time is not in the order of the ids: request k is made at minute (k * 7) % 25,
    // which visits every minute from 0 to 24 once. Sorting by id cannot give the right order by luck.
    const seeds = pendingRequests((index) => minute((index * 7) % 25));
    insertRequests(t.db, [...seeds, ...noise()]);
    const newestFirst = [...seeds].sort((a, b) => (a.createdAt! < b.createdAt! ? 1 : -1)).map((s) => s.id);

    const page1 = callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING' });
    const page2 = callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING', offset: 20 });

    expect(page1.requests).toHaveLength(20);
    expect(page1.has_more).toBe(true);
    expect(page2.requests).toHaveLength(5);
    expect(page2.has_more).toBe(false);

    const ids = [...idsOf(page1), ...idsOf(page2)];
    expect(new Set(ids).size).toBe(25); // no id on both pages, none twice
    expect(ids).toEqual(newestFirst); // all 25 and no other, newest first
    for (const request of [...page1.requests, ...page2.requests]) {
      expect(request.status).toBe('PENDING');
    }
  });

  it('list_requests: requests made at the same moment are still paged without overlap or gap (the id breaks the tie)', () => {
    // All 25 share one timestamp, and the page edge (20 | 21) falls inside the tie.
    const seeds = pendingRequests(() => minute(0));
    insertRequests(t.db, [...seeds, ...noise()]);
    const expected = seeds.map((s) => s.id).sort().reverse(); // r.id DESC

    const page1 = callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING' });
    const page2 = callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING', offset: 20 });
    // The same call again gives the same page: the order is fixed.
    const page1Again = callTool(t.db, listRequestsTool, CALLER, { status: 'PENDING' });

    expect([...idsOf(page1), ...idsOf(page2)]).toEqual(expected);
    expect(idsOf(page1Again)).toEqual(idsOf(page1));
  });

  it('list_requests: exactly 20 matches have no more, 21 have one more; an offset past the end is an empty page', () => {
    insertRequests(t.db, pendingRequests((index) => minute(index)).slice(0, 20));
    const exactly20 = callTool(t.db, listRequestsTool, CALLER, {});
    expect(exactly20.requests).toHaveLength(20);
    expect(exactly20.has_more).toBe(false);

    insertRequests(t.db, [{ id: 'req-21-more', status: 'PENDING', createdAt: minute(30) }]);
    const first = callTool(t.db, listRequestsTool, CALLER, {});
    const second = callTool(t.db, listRequestsTool, CALLER, { offset: 20 });
    expect(first.requests).toHaveLength(20);
    expect(first.has_more).toBe(true);
    expect(idsOf(second)).toEqual(['req-01']); // the oldest of the 21
    expect(second.has_more).toBe(false);

    expect(callTool(t.db, listRequestsTool, CALLER, { offset: 100 })).toEqual({ requests: [], has_more: false });
  });

  describe('list_participants and list_funds page the same way', () => {
    const addParticipants = (db: Db, count: number, from: number) => {
      const insert = db.prepare('INSERT INTO participants (id, nonprofit_id, name, created_at) VALUES (?, ?, ?, ?)');
      for (let n = from; n < from + count; n++) {
        const label = String(n).padStart(2, '0');
        insert.run(`extra_participant_${label}`, 'nonprofit_a', `Extra Participant ${label}`, minute(0));
      }
    };
    const addFunds = (db: Db, count: number, from: number) => {
      const insert = db.prepare(
        'INSERT INTO funds (id, nonprofit_id, name, allocation_cents, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      for (let n = from; n < from + count; n++) {
        const label = String(n).padStart(2, '0');
        insert.run(`extra_fund_${label}`, 'nonprofit_a', `Extra Fund ${label}`, 100000, minute(0));
      }
    };

    it('list_participants: 20 matches have no more; 21 give a page of 20 with has_more and a second page of 1', () => {
      addParticipants(t.db, 18, 1); // nonprofit A has 2 seed participants: 20 in all
      const exactly20 = callTool(t.db, listParticipantsTool, CALLER, {});
      expect(exactly20.participants).toHaveLength(20);
      expect(exactly20.has_more).toBe(false);

      addParticipants(t.db, 1, 19); // 21 in all
      const first = callTool(t.db, listParticipantsTool, CALLER, {});
      const second = callTool(t.db, listParticipantsTool, CALLER, { offset: 20 });
      expect(first.participants).toHaveLength(20);
      expect(first.has_more).toBe(true);
      expect(second.participants).toHaveLength(1);
      expect(second.has_more).toBe(false);

      // Ordered by name, no record twice, none missing: 2 seed participants and 19 extra ones.
      const names = [...first.participants, ...second.participants].map((p) => p.name);
      expect(names).toHaveLength(21);
      expect(names).toEqual([...names].sort());
      expect(new Set([...first.participants, ...second.participants].map((p) => p.id)).size).toBe(21);

      // A name filter narrows the matches, so has_more can become false.
      const narrowed = callTool(t.db, listParticipantsTool, CALLER, { name: 'extra participant 1' });
      expect(narrowed.participants).toHaveLength(10); // 10 to 19
      expect(narrowed.has_more).toBe(false);
    });

    it('list_funds: 20 matches have no more; 21 give a page of 20 with has_more and a second page of 1', () => {
      addFunds(t.db, 18, 1); // nonprofit A has 2 seed funds: 20 in all
      const exactly20 = callTool(t.db, listFundsTool, CALLER, {});
      expect(exactly20.funds).toHaveLength(20);
      expect(exactly20.has_more).toBe(false);

      addFunds(t.db, 1, 19); // 21 in all
      const first = callTool(t.db, listFundsTool, CALLER, {});
      const second = callTool(t.db, listFundsTool, CALLER, { offset: 20 });
      expect(first.funds).toHaveLength(20);
      expect(first.has_more).toBe(true);
      expect(second.funds).toHaveLength(1);
      expect(second.has_more).toBe(false);

      const names = [...first.funds, ...second.funds].map((f) => f.name);
      expect(names).toEqual([...names].sort());
      expect(new Set([...first.funds, ...second.funds].map((f) => f.id)).size).toBe(21);
    });
  });
});

import * as z from 'zod/v4';
import { formatCents } from './money.js';

// The request object and the fund summary object (spec/tools/00-common.md). Every tool that
// returns one of them builds it here, so the shapes cannot drift apart.

const REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAID'] as const;

/** A `requests` row, joined with its participant's and fund's names (see `REQUEST_SELECT`). */
export interface RequestRow {
  id: string;
  nonprofit_id: string;
  participant_id: string;
  fund_id: string;
  purpose: string;
  amount_cents: number;
  idempotency_key: string;
  status: (typeof REQUEST_STATUSES)[number];
  created_by: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  rejection_reason: string | null;
  participant_name: string;
  fund_name: string;
}

export interface FundRow {
  id: string;
  name: string;
  allocation_cents: number;
  committed_cents: number;
  paid_cents: number;
}

export const requestObjectSchema = z.strictObject({
  id: z.string(),
  status: z.enum(REQUEST_STATUSES),
  participant_id: z.string(),
  participant_name: z.string(),
  fund_id: z.string(),
  fund_name: z.string(),
  purpose: z.string(),
  amount: z.string(),
  created_by: z.string(),
  created_at: z.string(),
  decided_by: z.string().nullable(),
  decided_at: z.string().nullable(),
  paid_by: z.string().nullable(),
  paid_at: z.string().nullable(),
  rejection_reason: z.string().nullable(),
});

export const fundSummarySchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  allocation: z.string(),
  committed: z.string(),
  paid: z.string(),
  available: z.string(),
});

export type RequestObject = z.output<typeof requestObjectSchema>;
export type FundSummary = z.output<typeof fundSummarySchema>;

export function formatRequest(row: RequestRow): RequestObject {
  return {
    id: row.id,
    status: row.status,
    participant_id: row.participant_id,
    participant_name: row.participant_name,
    fund_id: row.fund_id,
    fund_name: row.fund_name,
    purpose: row.purpose,
    amount: formatCents(row.amount_cents),
    created_by: row.created_by,
    created_at: row.created_at,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    paid_by: row.paid_by,
    paid_at: row.paid_at,
    rejection_reason: row.rejection_reason,
  };
}

/** `available = allocation - committed - paid` (FUND-1), computed in cents, then formatted. */
export function formatFund(row: FundRow): FundSummary {
  const availableCents = row.allocation_cents - row.committed_cents - row.paid_cents;
  return {
    id: row.id,
    name: row.name,
    allocation: formatCents(row.allocation_cents),
    committed: formatCents(row.committed_cents),
    paid: formatCents(row.paid_cents),
    available: formatCents(availableCents),
  };
}

/** Callers append the `WHERE`, which always includes `r.nonprofit_id = ?` (TENANT-1). */
export const REQUEST_SELECT =
  'SELECT r.*, p.name AS participant_name, f.name AS fund_name FROM requests r JOIN participants p ON p.id = r.participant_id JOIN funds f ON f.id = r.fund_id';

/** UTC, millisecond precision, for example 2026-12-08T10:00:00.000Z. */
export function nowIso(): string {
  return new Date().toISOString();
}

import * as z from 'zod/v4';

// Dollars in, dollars out, integer cents inside (INPUT-1, INPUT-2). Only integer and string
// operations are used here: no parseFloat, no toFixed, no division.

/** At most nine digits before the decimal point and at most two after it. */
const AMOUNT_PATTERN = /^\d{1,9}(\.\d{1,2})?$/;

/**
 * An amount as clients send it: a decimal USD string greater than zero, for example "300.10".
 * A JSON number is rejected. The value stays a string; convert it with `toCents`.
 */
export const amountSchema = z
  .string()
  .regex(AMOUNT_PATTERN, {
    // The wording of spec/tools/03-create-request.md, example 6; `validateInput` puts `amount: ` in front.
    error: 'must be a dollar amount with at most 2 decimals, for example "300.00"',
    abort: true,
  })
  .refine((amount) => /[1-9]/.test(amount), { error: 'must be greater than zero' });

/** "100" → 10000, "100.1" → 10010, "100.01" → 10001. Only for strings that passed `amountSchema`. */
export function toCents(amount: string): number {
  if (!AMOUNT_PATTERN.test(amount)) {
    throw new Error('toCents: the amount has not been validated');
  }
  const point = amount.indexOf('.');
  const whole = point === -1 ? amount : amount.slice(0, point);
  const fraction = point === -1 ? '' : amount.slice(point + 1);
  return Number.parseInt(whole + fraction.padEnd(2, '0'), 10);
}

/** 10001 → "100.01", 30 → "0.30", 0 → "0.00": always exactly two decimals. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error(`formatCents: expected a non-negative integer number of cents, got ${cents}`);
  }
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

import { describe, expect, it } from 'vitest';
import * as z from 'zod/v4';
import { toErrorBody, validateInput, type ErrorBody } from '../../src/core/errors.js';
import { formatFund } from '../../src/core/format.js';
import { amountSchema, formatCents, toCents } from '../../src/core/money.js';

// T2 gate: the money table of AC-08 and the amount row of AC-21 (spec/acceptance.md), plus the
// conversion table in spec/tools/00-common.md → "Money at the boundary". Dollars in, integer cents
// inside, dollars out with exactly two decimals (INPUT-1, INPUT-2).

/** An input with one amount field, validated the way the shared middleware validates every tool input. */
const amountInput = z.strictObject({ amount: amountSchema });

/** The error body of a call that should fail, or undefined if it did not fail. */
function errorOf(call: () => unknown): ErrorBody | undefined {
  try {
    call();
  } catch (error) {
    return toErrorBody(error);
  }
  return undefined;
}

describe('AC-08: exact cents', () => {
  // spec/tools/00-common.md → "Money at the boundary": input, stored (cents), returned.
  const boundaryTable: Array<[input: string, cents: number, returned: string]> = [
    ['100', 10000, '100.00'],
    ['100.1', 10010, '100.10'],
    ['100.01', 10001, '100.01'],
  ];

  it.each(boundaryTable)('AC-08: %s is stored as %i cents and returned as %s', (input, cents, returned) => {
    expect(validateInput(amountInput, { amount: input })).toEqual({ amount: input });
    expect(toCents(input)).toBe(cents);
    expect(formatCents(cents)).toBe(returned);
  });

  it('AC-08: "0.10" and "0.20" add up to exactly 30 cents; the fund shows committed "0.30" and available "9999.70"', () => {
    const committed = toCents('0.10') + toCents('0.20');
    expect(committed).toBe(30);
    // a_fund_1: $10,000.00 allocation, untouched before the two approvals.
    const fund = formatFund({
      id: 'a_fund_1',
      name: 'Housing Assistance Grant',
      allocation_cents: toCents('10000'),
      committed_cents: committed,
      paid_cents: 0,
    });
    expect(fund).toEqual({
      id: 'a_fund_1',
      name: 'Housing Assistance Grant',
      allocation: '10000.00',
      committed: '0.30',
      paid: '0.00',
      available: '9999.70',
    });
  });

  it('AC-08: the smallest and the largest amount convert exactly', () => {
    expect(toCents('0.01')).toBe(1);
    expect(formatCents(1)).toBe('0.01');
    expect(toCents('999999999.99')).toBe(99999999999);
    expect(formatCents(99999999999)).toBe('999999999.99');
  });

  it('AC-08: every amount is returned with exactly two decimals', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(5)).toBe('0.05');
    expect(formatCents(30)).toBe('0.30');
    expect(formatCents(100)).toBe('1.00');
    expect(formatCents(1000000)).toBe('10000.00');
  });

  it('AC-08: cents → dollars → cents is exact for every value from 0 to 100000 cents and near the maximum', () => {
    const values = [
      ...Array.from({ length: 100001 }, (_, cents) => cents),
      ...Array.from({ length: 1000 }, (_, i) => 99999999999 - i),
    ];
    for (const cents of values) {
      const dollars = formatCents(cents);
      expect(dollars).toMatch(/^\d+\.\d{2}$/);
      expect(toCents(dollars)).toBe(cents);
    }
  }, 60_000);

  it('AC-08: the cents value is always an integer, never a fraction of a cent', () => {
    for (const input of ['0.1', '0.01', '0.29', '1.15', '4.35', '100.1', '999999999.99']) {
      expect(Number.isSafeInteger(toCents(input))).toBe(true);
    }
    // Values that a naive parseFloat(x) * 100 gets wrong.
    expect(toCents('0.29')).toBe(29);
    expect(toCents('1.15')).toBe(115);
    expect(toCents('4.35')).toBe(435);
  });

  it('AC-08: only whole, non-negative cents can be formatted; anything else is refused, not rounded', () => {
    for (const bad of [0.5, 10.01, -1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => formatCents(bad)).toThrow();
    }
  });

  it('AC-08: an amount string that was not validated is never converted', () => {
    for (const bad of ['abc', '', '10.999', '-5', '1e5', ' 100']) {
      expect(() => toCents(bad)).toThrow();
    }
  });
});

describe('AC-21: an invalid amount is rejected with 400 VALIDATION_ERROR', () => {
  // The amount row of AC-21; "the JSON number 300" is the number, not the string.
  const invalidAmounts: unknown[] = ['0', '0.00', '-5', '10.999', 'abc', '', '1000000000', 300];

  it.each(invalidAmounts.map((amount) => [JSON.stringify(amount), amount]))(
    'AC-21: amount %s fails with 400 VALIDATION_ERROR',
    (_label, amount) => {
      expect(errorOf(() => validateInput(amountInput, { amount }))).toMatchObject({
        status: 400,
        code: 'VALIDATION_ERROR',
      });
    },
  );

  it('AC-21: a missing amount fails with 400 VALIDATION_ERROR', () => {
    expect(errorOf(() => validateInput(amountInput, {}))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('AC-21: other values outside INPUT-1 fail with 400 VALIDATION_ERROR (no padding, exponent, bare point or other number forms)', () => {
    for (const amount of [' 100', '100 ', '100\n', '1e5', '.5', '5.', '+5', '1,000.00', '0x10', '000000000.00', 100.5, null]) {
      expect(errorOf(() => validateInput(amountInput, { amount })), JSON.stringify(amount)).toMatchObject({
        status: 400,
        code: 'VALIDATION_ERROR',
      });
    }
  });

  it('AC-21: a valid amount passes unchanged, as a string, and passes again when validated a second time', () => {
    for (const amount of ['0.01', '1', '100', '100.1', '100.01', '999999999', '999999999.99']) {
      const once = validateInput(amountInput, { amount });
      expect(once).toEqual({ amount });
      expect(validateInput(amountInput, once)).toEqual({ amount });
    }
  });
});

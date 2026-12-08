import { describe, expect, it } from 'vitest';
import { ToolError, errorResult, toErrorBody, type ErrorBody, type ErrorCode } from '../../src/core/errors.js';

// T2 review fixes. SYS-7 (spec/requirements.md): every error, from any step, is returned in the
// one structured error shape; an unexpected failure is 500 INTERNAL_ERROR with no internal detail.
// AC-25 (spec/acceptance.md): each error result is marked as an error and carries structured
// `status`, `code` and `message`, with `status` matching `code`; a forced internal failure returns
// 500 INTERNAL_ERROR with no internal detail. The AC-25 run through a real MCP server is T5/T6;
// these are the unit-level checks of the two functions that build the result.

// spec/requirements.md → Error codes, written out here and not read from the code under test.
const STATUS_OF: Array<[code: ErrorCode, status: number]> = [
  ['VALIDATION_ERROR', 400],
  ['UNAUTHENTICATED', 401],
  ['FORBIDDEN', 403],
  ['NOT_FOUND', 404],
  ['INVALID_STATE', 409],
  ['IDEMPOTENCY_CONFLICT', 409],
  ['INSUFFICIENT_FUNDS', 422],
  ['AMOUNT_EXCEEDS_ALLOCATION', 422],
  ['INTERNAL_ERROR', 500],
];
const BUSINESS_CODES = STATUS_OF.filter(([code]) => code !== 'INTERNAL_ERROR');

// A string that must never come out of an INTERNAL_ERROR.
const LEAK = 'LEAK-4f7a9c: SQLITE_CORRUPT at /var/data/community-bridge.db';

/** The error result's text content, parsed. */
function textOf(result: ReturnType<typeof errorResult>): unknown {
  expect(result.content).toHaveLength(1);
  expect(result.content[0]?.type).toBe('text');
  return JSON.parse(result.content[0]?.text ?? 'null');
}

describe('SYS-7: toErrorBody', () => {
  it('SYS-7: a ToolError whose code is INTERNAL_ERROR gives 500 INTERNAL_ERROR with no details and none of its own text', () => {
    const body = toErrorBody(new ToolError('INTERNAL_ERROR', LEAK, { sql: LEAK, path: '/var/data' }));

    expect({ status: body.status, code: body.code }).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
    expect(body).not.toHaveProperty('details');
    expect(JSON.stringify(body)).not.toContain('LEAK-4f7a9c');
    expect(JSON.stringify(body)).not.toContain('/var/data');
  });

  it('SYS-7: a ToolError with code INTERNAL_ERROR gives the same body as an unexpected error does', () => {
    const generic = toErrorBody(new Error(LEAK));

    expect(toErrorBody(new ToolError('INTERNAL_ERROR', LEAK, { sql: LEAK }))).toEqual(generic);
    expect(toErrorBody(new ToolError('INTERNAL_ERROR', 'other text'))).toEqual(generic);
  });

  it.each([
    ['an Error', new Error(LEAK)],
    ['a TypeError', new TypeError(LEAK)],
    ['a string', LEAK],
    ['an object', { message: LEAK, code: 'FORBIDDEN', status: 403 }],
    ['undefined', undefined],
    ['null', null],
  ])('SYS-7: %s that is not a ToolError gives 500 INTERNAL_ERROR with no details and none of its own text', (_what, thrown) => {
    const body = toErrorBody(thrown);

    expect({ status: body.status, code: body.code }).toEqual({ status: 500, code: 'INTERNAL_ERROR' });
    expect(body).not.toHaveProperty('details');
    expect(JSON.stringify(body)).not.toContain('LEAK-4f7a9c');
  });

  it.each(BUSINESS_CODES)('SYS-7: a ToolError with code %s (status %i) keeps its own body, details included', (code, status) => {
    const error = new ToolError(code, `a message for ${code}`, { field: 'amount', current_status: 'APPROVED' });

    const body = toErrorBody(error);

    expect({ status: body.status, code: body.code }).toEqual({ status, code });
    expect(body).toEqual(error.toBody());
    expect(body.details).toEqual({ field: 'amount', current_status: 'APPROVED' });
  });

  it('SYS-7: a ToolError without details keeps a body without a details field', () => {
    const body = toErrorBody(new ToolError('FORBIDDEN', 'case_worker may not call approve_request'));

    expect({ status: body.status, code: body.code }).toEqual({ status: 403, code: 'FORBIDDEN' });
    expect(body).not.toHaveProperty('details');
  });
});

describe('AC-25: errorResult', () => {
  it.each(STATUS_OF)('AC-25: %s: the result is marked as an error and carries status %i, the code and a message', (code, status) => {
    const result = errorResult(toErrorBody(new ToolError(code, `a message for ${code}`, { field: 'x' })));

    expect(result.isError).toBe(true);
    expect({ status: result.structuredContent.status, code: result.structuredContent.code }).toEqual({ status, code });
    expect(typeof result.structuredContent.message).toBe('string');
    expect(result.structuredContent.message).not.toBe('');
    // The text content carries the same body as the structured content.
    expect(textOf(result)).toEqual(result.structuredContent);
  });

  it.each([
    [200, 'FORBIDDEN', 403],
    [500, 'NOT_FOUND', 404],
    [404, 'INTERNAL_ERROR', 500],
    [0, 'INSUFFICIENT_FUNDS', 422],
    [409, 'VALIDATION_ERROR', 400],
  ] satisfies Array<[claimed: number, code: ErrorCode, status: number]>)(
    'AC-25: a body with status %i but code %s is sent with status %i, the status of its code, in both contents',
    (claimed, code, status) => {
      const result = errorResult({ status: claimed, code, message: 'm', details: { k: 'v' } });

      expect({ status: result.structuredContent.status, code: result.structuredContent.code }).toEqual({ status, code });
      expect(textOf(result)).toMatchObject({ status, code });
      expect(textOf(result)).toEqual(result.structuredContent);
    },
  );

  it('AC-25: errorResult keeps the message and details of the body it is given, and does not change that body', () => {
    const body: ErrorBody = {
      status: 404,
      code: 'NOT_FOUND',
      message: 'Fund not found',
      details: { field: 'fund_id' },
    };
    const before = structuredClone(body);

    const result = errorResult(body);

    expect(result.structuredContent).toEqual(before);
    expect(textOf(result)).toEqual(before);
    expect(body).toEqual(before);
  });

  it('AC-25: a body without details is sent without a details field', () => {
    const result = errorResult({ status: 401, code: 'UNAUTHENTICATED', message: 'No caller identity' });

    expect(result.structuredContent).not.toHaveProperty('details');
    expect(textOf(result)).not.toHaveProperty('details');
  });

  it('AC-25: a forced internal failure returns 500 INTERNAL_ERROR with no internal detail, as the tool wrapper builds it', () => {
    for (const failure of [new Error(LEAK), new ToolError('INTERNAL_ERROR', LEAK, { sql: LEAK })]) {
      const result = errorResult(toErrorBody(failure));

      expect(result.isError).toBe(true);
      expect({ status: result.structuredContent.status, code: result.structuredContent.code }).toEqual({
        status: 500,
        code: 'INTERNAL_ERROR',
      });
      expect(JSON.stringify(result)).not.toContain('LEAK-4f7a9c');
      expect(JSON.stringify(result)).not.toContain('SQLITE_CORRUPT');
    }
  });
});

import * as z from 'zod/v4';

// The one error shape (spec/tools/00-common.md → Errors) and the codes of
// spec/requirements.md → Error codes. Clients branch on `code`; `status` is its category.

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_STATE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INSUFFICIENT_FUNDS'
  | 'AMOUNT_EXCEEDS_ALLOCATION'
  | 'INTERNAL_ERROR';

export const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INSUFFICIENT_FUNDS: 422,
  AMOUNT_EXCEEDS_ALLOCATION: 422,
  INTERNAL_ERROR: 500,
};

export interface ErrorBody {
  status: number;
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * A business error. Tool logic throws it (inside a transaction, the throw rolls the
 * transaction back); the tool wrapper catches it and returns `toBody()` as the result.
 */
export class ToolError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    if (details !== undefined) {
      this.details = details;
    }
  }

  toBody(): ErrorBody {
    const body: ErrorBody = { status: this.status, code: this.code, message: this.message };
    if (this.details !== undefined) {
      body.details = this.details;
    }
    return body;
  }
}

/**
 * Parses `raw` with the tool's own schema (INPUT-3). Every problem is reported as
 * `<field>: <problem>`; problems that belong to the input as a whole (for example
 * unknown keys) are reported under `input`.
 */
export function validateInput<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const message = result.error.issues
      .map((issue) => `${issue.path.length > 0 ? issue.path.map(String).join('.') : 'input'}: ${issue.message}`)
      .join('; ');
    throw new ToolError('VALIDATION_ERROR', message);
  }
  return result.data;
}

/**
 * A `ToolError` keeps its own body. `INTERNAL_ERROR` never does: whether it comes from a
 * `ToolError` or from anything else (a bug), the body is 500 with no internal detail (SYS-7).
 */
export function toErrorBody(err: unknown): ErrorBody {
  if (err instanceof ToolError && err.code !== 'INTERNAL_ERROR') {
    return err.toBody();
  }
  return { status: STATUS_BY_CODE.INTERNAL_ERROR, code: 'INTERNAL_ERROR', message: 'Internal error' };
}

export function successResult<T extends Record<string, unknown>>(output: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

/**
 * The tool result for an error. `status` always comes from the code (`STATUS_BY_CODE`), never from
 * the body passed in, so a result whose status disagrees with its code cannot be sent (AC-25).
 */
export function errorResult(body: ErrorBody) {
  const sent: ErrorBody = { status: STATUS_BY_CODE[body.code], code: body.code, message: body.message };
  if (body.details !== undefined) {
    sent.details = body.details;
  }
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(sent) }],
    structuredContent: sent,
  };
}

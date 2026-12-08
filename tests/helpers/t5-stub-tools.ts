import * as z from 'zod/v4';
import { ToolError } from '../../src/core/errors.js';
import { amountSchema } from '../../src/core/money.js';
import { tools as registryTools } from '../../src/tools/index.js';
import type { ToolContext, ToolDefinition } from '../../src/tools/types.js';

// Stub tools for the T5 tests: the real names and roles of the registry, with stand-in logic.
// The real logic is written in T3 and T4; T6 repeats the logic-dependent rows against it.
//
// Every stub echoes the caller the pipeline resolved and the input it received, except for the
// inputs below, which make it fail in a chosen way.

export const STUB = {
  /** approve_request -> 404 NOT_FOUND */
  unknownRequestId: 'stub_unknown_request',
  /** approve_request -> 409 INVALID_STATE */
  approvedRequestId: 'stub_approved_request',
  /** approve_request -> 422 INSUFFICIENT_FUNDS */
  overBudgetRequestId: 'stub_over_budget_request',
  /** approve_request -> throws a plain Error whose message is `internalDetail` (a bug) */
  crashRequestId: 'stub_crash_request',
  /** approve_request -> returns output that does not match its output schema (a bug) */
  badOutputRequestId: 'stub_bad_output_request',
  /** create_request -> 409 IDEMPOTENCY_CONFLICT */
  reusedIdempotencyKey: 'stub-reused-idempotency-key',
  /** create_request -> 422 AMOUNT_EXCEEDS_ALLOCATION */
  tooLargeAmount: '999999999.99',
  /** Text of the forced internal failure: it must reach stderr and never the client. */
  internalDetail: 'SQLITE_CORRUPT: database disk image is malformed at /srv/secret/stub.db',
} as const;

const echoOutputSchema = z.strictObject({
  tool: z.string(),
  caller: z.strictObject({ staff_id: z.string(), role: z.string(), nonprofit_id: z.string() }),
  input: z.record(z.string(), z.unknown()),
});

/** What every successful stub call returns. */
export type StubEcho = z.output<typeof echoOutputSchema>;

function echo(name: string, { caller }: ToolContext, input: Record<string, unknown>): StubEcho {
  return {
    tool: name,
    caller: { staff_id: caller.staffId, role: caller.role, nonprofit_id: caller.nonprofitId },
    input,
  };
}

// The input tables of spec/tools/03-create-request.md and 04-approve-request.md, so that a test can
// make exactly one thing wrong. Strings are trimmed before length checks (00-common.md).
const createRequestInput = z.strictObject({
  participant_id: z.string().trim().min(1).max(64),
  fund_id: z.string().trim().min(1).max(64),
  amount: amountSchema,
  purpose: z.string().trim().min(1).max(200),
  idempotency_key: z.string().trim().min(8).max(64),
});
const requestIdInput = z.strictObject({ request_id: z.string().trim().min(1).max(64) });

type Handler = ToolDefinition['handler'];

const stubLogic: Record<string, { inputSchema: z.ZodObject<any>; handler?: Handler }> = {
  create_request: {
    inputSchema: createRequestInput,
    handler: (ctx, input: z.output<typeof createRequestInput>) => {
      if (input.idempotency_key === STUB.reusedIdempotencyKey) {
        throw new ToolError('IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different data');
      }
      if (input.amount === STUB.tooLargeAmount) {
        throw new ToolError('AMOUNT_EXCEEDS_ALLOCATION', 'Amount is larger than the fund allocation');
      }
      return echo('create_request', ctx, input);
    },
  },
  approve_request: {
    inputSchema: requestIdInput,
    handler: (ctx, input: z.output<typeof requestIdInput>) => {
      switch (input.request_id) {
        case STUB.unknownRequestId:
          throw new ToolError('NOT_FOUND', 'Request not found', { field: 'request_id' });
        case STUB.approvedRequestId:
          throw new ToolError('INVALID_STATE', 'Request is APPROVED, expected PENDING', { current_status: 'APPROVED' });
        case STUB.overBudgetRequestId:
          throw new ToolError('INSUFFICIENT_FUNDS', 'Fund does not have enough available money');
        case STUB.crashRequestId:
          throw new Error(STUB.internalDetail);
        case STUB.badOutputRequestId:
          return { not_in_the_output_schema: true };
        default:
          return echo('approve_request', ctx, input);
      }
    },
  },
};

/** The 9 registry tools (same names, same roles, same order) with stub schemas and logic. */
export const stubTools: readonly ToolDefinition[] = registryTools.map((tool) => {
  const logic = stubLogic[tool.name];
  return {
    name: tool.name,
    allowedRoles: tool.allowedRoles,
    description: `Test stub of ${tool.name}`,
    inputSchema: logic?.inputSchema ?? z.strictObject({}),
    outputSchema: echoOutputSchema,
    handler: logic?.handler ?? ((ctx: ToolContext, input: Record<string, unknown>) => echo(tool.name, ctx, input)),
  };
});

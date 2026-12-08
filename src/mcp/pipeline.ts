import { AsyncLocalStorage } from 'node:async_hooks';
import type { CallToolResult, JSONRPCRequest, McpServer, Result } from '@modelcontextprotocol/server';
import type { Db } from '../db/connection.js';
import {
  STATUS_BY_CODE,
  ToolError,
  errorResult,
  successResult,
  toErrorBody,
  validateInput,
  type ErrorBody,
  type ErrorCode,
} from '../core/errors.js';
import { resolveCaller, type Caller } from '../core/identity.js';
import type { ToolDefinition } from '../tools/types.js';
import { UNKNOWN_STAFF, logInternalError, logToolCall } from './logging.js';

// The pipeline of spec/tools/00-common.md, run for every tool call:
//
//   middleware   1. identity -> 401   2. role -> 403   3. input -> 400   (first failure answers)
//   wrapper      4. tool logic: a ToolError becomes its own error result; anything else is a bug,
//                   logged in full to stderr and answered with 500 INTERNAL_ERROR (SYS-7)
//
// The middleware sits in front of the SDK's `tools/call` handler, so it runs before the SDK's own
// argument validation. It also writes the one log line per call (SYS-4).

/** The middleware type of the SDK's (experimental) `server.server.use`. */
type ToolCallMiddleware = Parameters<McpServer['server']['use']>[1];

/**
 * The caller of the tool call being served. The middleware resolves it and runs the rest of the
 * call inside `run`, so the wrapper of that same call reads it; concurrent calls never share it.
 */
const callerOfThisCall = new AsyncLocalStorage<Caller>();

export interface PipelineOptions {
  db: Db;
  tools: readonly ToolDefinition[];
  /** The raw `STAFF_ID` the server was started with. Resolved again on every call (AUTH-1). */
  staffId: string | undefined;
}

/** Steps 1 to 3 for every `tools/call`, and the log line for every call. Never throws. */
export function createToolCallMiddleware({ db, tools, staffId }: PipelineOptions): ToolCallMiddleware {
  const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));

  return async (request, ctx, next) => {
    // The SDK has not validated params yet: nothing in them is trusted.
    const params: NonNullable<JSONRPCRequest['params']> = request.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    let staff = UNKNOWN_STAFF;
    let result: Result;
    try {
      // 1. Identity (AUTH-1, AUTH-2): missing, blank or unknown STAFF_ID -> 401, for any tool name.
      const caller = resolveCaller(db, staffId);
      staff = caller.staffId;

      const tool = toolsByName.get(toolName);
      if (tool === undefined) {
        throw new ToolError('VALIDATION_ERROR', `name: Unknown tool "${toolName}"`);
      }

      // 2. Role (ROLE-5): checked before the input is looked at.
      if (!tool.allowedRoles.includes(caller.role)) {
        throw new ToolError('FORBIDDEN', `${caller.role} may not call ${tool.name}`);
      }

      // 3. Input (INPUT-3, AUTH-3): the tool's own strict schema; unknown fields are rejected.
      // Only a missing `arguments` counts as {} (MCP makes it optional); null or any other value is
      // validated as sent, so it fails the object schema.
      const input = validateInput(tool.inputSchema, params.arguments === undefined ? {} : params.arguments);

      // 4. The SDK's handler, which calls the wrapper below, with the validated input.
      const forwarded = { ...request, params: { ...params, arguments: input } };
      result = checkedResult(tool.name, await callerOfThisCall.run(caller, () => next(forwarded, ctx)));
    } catch (error) {
      if (isUnexpected(error)) {
        logInternalError(toolName, error);
      }
      result = errorResult(toErrorBody(error));
    }
    logToolCall(staff, toolName, outcomeOf(result));
    return result;
  };
}

/**
 * The handler registered with the SDK for `tool`. It runs the tool logic for the caller the
 * middleware resolved. A `ToolError` is returned in the one error shape; any other failure is
 * logged in full to stderr and returned as `INTERNAL_ERROR` with no internal detail. Never throws:
 * a throw would reach the SDK, which would drop `status` and `code`.
 */
export function wrapToolHandler(tool: ToolDefinition, db: Db): (input: unknown) => CallToolResult {
  return (input) => {
    try {
      const caller = callerOfThisCall.getStore();
      if (caller === undefined) {
        // Only the middleware sets the caller; without it, steps 1 to 3 have not run.
        throw new Error(`${tool.name} was reached without passing through the tools/call middleware`);
      }
      return successResult(tool.handler({ db, caller }, input));
    } catch (error) {
      if (isUnexpected(error)) {
        logInternalError(tool.name, error);
      }
      return errorResult(toErrorBody(error));
    }
  };
}

/**
 * The wrapper's results pass through unchanged. An error result without the one shape can only
 * come from the SDK itself, after the wrapper (for example tool output that does not match the
 * tool's output schema): a bug, so it is logged and answered with `INTERNAL_ERROR` (SYS-7).
 */
function checkedResult(toolName: string, result: Result): Result {
  if (result.isError !== true || isErrorBody(result.structuredContent)) {
    return result;
  }
  const failure = new Error(`The SDK returned an error result without the error shape: ${JSON.stringify(result.content)}`);
  logInternalError(toolName, failure);
  return errorResult(toErrorBody(failure));
}

/** A failure answered with INTERNAL_ERROR: logged in full. Business errors are not logged. */
function isUnexpected(error: unknown): boolean {
  return !(error instanceof ToolError) || error.code === 'INTERNAL_ERROR';
}

function isErrorBody(value: unknown): value is ErrorBody {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { status, code, message } = value as Record<string, unknown>;
  return (
    typeof code === 'string' &&
    Object.hasOwn(STATUS_BY_CODE, code) &&
    status === STATUS_BY_CODE[code as ErrorCode] &&
    typeof message === 'string'
  );
}

function outcomeOf(result: Result): string {
  const body = result.structuredContent;
  return result.isError === true && isErrorBody(body) ? `${body.status} ${body.code}` : 'OK';
}

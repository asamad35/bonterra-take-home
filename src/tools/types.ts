import type * as z from 'zod/v4';
import type { Db } from '../db/connection.js';
import type { Caller, Role } from '../core/identity.js';

export interface ToolContext {
  db: Db;
  caller: Caller;
}

/**
 * One tool. The shared middleware checks identity, `allowedRoles` and `inputSchema` before
 * `handler` runs, so the handler receives validated input. The handler is synchronous and
 * throws business errors as `ToolError` (inside a transaction, the throw rolls it back).
 *
 * `inputSchema` is a `z.strictObject` that re-parses its own output unchanged (the SDK
 * validates again after the middleware): no `.transform()` or type-changing pipes.
 */
export interface ToolDefinition<I = any, O = any> {
  name: string;
  description: string;
  allowedRoles: readonly Role[];
  inputSchema: z.ZodObject<any>;
  outputSchema: z.ZodObject<any>;
  handler: (ctx: ToolContext, input: I) => O;
}

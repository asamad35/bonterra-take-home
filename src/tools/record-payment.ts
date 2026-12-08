import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';

export const recordPaymentTool: ToolDefinition = {
  name: 'record_payment',
  description: 'Not implemented yet.',
  allowedRoles: ['finance'],
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({}),
  handler: () => {
    throw new Error('not implemented');
  },
};

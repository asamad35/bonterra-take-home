import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';

export const listRequestsTool: ToolDefinition = {
  name: 'list_requests',
  description: 'Not implemented yet.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({}),
  handler: () => {
    throw new Error('not implemented');
  },
};

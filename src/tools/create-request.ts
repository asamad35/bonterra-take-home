import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';

export const createRequestTool: ToolDefinition = {
  name: 'create_request',
  description: 'Not implemented yet.',
  allowedRoles: ['case_worker'],
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({}),
  handler: () => {
    throw new Error('not implemented');
  },
};

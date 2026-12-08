import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';

export const approveRequestTool: ToolDefinition = {
  name: 'approve_request',
  description: 'Not implemented yet.',
  allowedRoles: ['program_manager'],
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({}),
  handler: () => {
    throw new Error('not implemented');
  },
};

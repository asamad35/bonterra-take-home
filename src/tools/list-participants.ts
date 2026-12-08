import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';

export const listParticipantsTool: ToolDefinition = {
  name: 'list_participants',
  description: 'Not implemented yet.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({}),
  handler: () => {
    throw new Error('not implemented');
  },
};

import * as z from 'zod/v4';
import { ToolError } from '../core/errors.js';
import { REQUEST_SELECT, formatRequest, requestObjectSchema, type RequestRow } from '../core/format.js';
import type { ToolDefinition } from './types.js';
import { idField } from './read-common.js';

// Tool 7, spec/tools/07-get-request.md. Requirements: ROLE-1, REQ-4, REQ-5, REQ-7, TENANT-1, TENANT-2.

const inputSchema = z.strictObject({
  request_id: idField,
});

const outputSchema = z.strictObject({
  request: requestObjectSchema,
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;

export const getRequestTool: ToolDefinition<Input, Output> = {
  name: 'get_request',
  description:
    'Get one assistance request in your nonprofit by its id. Returns its status, amount, purpose, the participant and fund (ids and names), and who created, decided and paid it.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema,
  outputSchema,
  handler: ({ db, caller }, input) => {
    const row = db
      .prepare<[string, string], RequestRow>(`${REQUEST_SELECT} WHERE r.id = ? AND r.nonprofit_id = ?`)
      .get(input.request_id, caller.nonprofitId);

    // A request of another nonprofit gives the same answer as an id that does not exist (TENANT-2).
    if (row === undefined) {
      throw new ToolError('NOT_FOUND', 'Request not found');
    }
    return { request: formatRequest(row) };
  },
};

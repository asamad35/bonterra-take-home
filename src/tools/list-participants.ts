import * as z from 'zod/v4';
import type { ToolDefinition } from './types.js';
import { PAGE_SIZE, nameFilterField, offsetField, toPage } from './read-common.js';

// Tool 1, spec/tools/01-list-participants.md. Requirements: ROLE-1, TENANT-1, SYS-5.

const inputSchema = z.strictObject({
  name: nameFilterField,
  offset: offsetField,
});

const outputSchema = z.strictObject({
  participants: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  has_more: z.boolean(),
});

type Input = z.output<typeof inputSchema>;
type Output = z.output<typeof outputSchema>;
type ParticipantRow = Output['participants'][number];

export const listParticipantsTool: ToolDefinition<Input, Output> = {
  name: 'list_participants',
  description:
    'List participants in your nonprofit. Optionally pass `name` to keep only those whose name contains it. Returns up to 20, ordered by name. Use this to get a `participant_id` before creating a request. If `has_more` is true, call again with `offset` increased by 20, or pass a longer `name`.',
  allowedRoles: ['case_worker', 'program_manager', 'finance'],
  inputSchema,
  outputSchema,
  handler: ({ db, caller }, input) => {
    // The nonprofit condition comes first and is always there (TENANT-1).
    const conditions = ['nonprofit_id = ?'];
    const params: Array<string | number> = [caller.nonprofitId];
    if (input.name !== undefined) {
      // Plain-text match, ASCII case-insensitive: `%` and `_` mean nothing here.
      conditions.push('instr(lower(name), lower(?)) > 0');
      params.push(input.name);
    }

    const rows = db
      .prepare<Array<string | number>, ParticipantRow>(
        `SELECT id, name FROM participants WHERE ${conditions.join(' AND ')} ORDER BY name, id LIMIT ? OFFSET ?`,
      )
      .all(...params, PAGE_SIZE + 1, input.offset);

    const { items, hasMore } = toPage(rows);
    return { participants: items, has_more: hasMore };
  },
};

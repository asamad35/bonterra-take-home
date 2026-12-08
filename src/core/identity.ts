import type { Db } from '../db/connection.js';
import { ToolError } from './errors.js';

export type Role = 'case_worker' | 'program_manager' | 'finance';

/** Who is calling. The only source of the caller's role and nonprofit (AUTH-1, AUTH-3). */
export interface Caller {
  staffId: string;
  role: Role;
  nonprofitId: string;
}

interface StaffRow {
  id: string;
  role: Role;
  nonprofit_id: string;
}

/**
 * Resolves `STAFF_ID` to a staff record on every tool call (AUTH-1, AUTH-2). Surrounding
 * whitespace is ignored; the rest must match `staff.id` exactly, including letter case.
 * Missing, empty or unknown: 401 UNAUTHENTICATED.
 */
export function resolveCaller(db: Db, rawStaffId: string | undefined): Caller {
  const staffId = rawStaffId?.trim() ?? '';
  if (staffId === '') {
    throw new ToolError('UNAUTHENTICATED', 'No caller identity: STAFF_ID is not set');
  }
  const row = db
    .prepare<[string], StaffRow>('SELECT id, role, nonprofit_id FROM staff WHERE id = ?')
    .get(staffId);
  // `row.id === staffId` keeps the match case-sensitive whatever collation the column has.
  if (row === undefined || row.id !== staffId) {
    throw new ToolError('UNAUTHENTICATED', 'STAFF_ID does not match any staff member');
  }
  return { staffId: row.id, role: row.role, nonprofitId: row.nonprofit_id };
}

// Application logs (spec/operations.md → Logs, SYS-4). Everything goes to stderr: stdout carries
// MCP protocol messages only, and anything else written there would corrupt the protocol.

/** Shown in place of the staff id when the caller's identity could not be resolved. */
export const UNKNOWN_STAFF = '(unknown)';

// Column widths of the example in spec/operations.md; a longer value only shifts its row.
const STAFF_WIDTH = 14;
const TOOL_WIDTH = 15;
const MAX_TOOL_NAME_LENGTH = 64;

/**
 * The one line written for every tool call: time, staff id (or `(unknown)`), tool name and the
 * outcome, `OK` or `<status> <code>`. Nothing from the tool's input or output is logged (no
 * purpose, rejection reason or names).
 */
export function logToolCall(staffId: string, toolName: string, outcome: string): void {
  const time = new Date().toISOString();
  console.error(`${time}  ${staffId.padEnd(STAFF_WIDTH)}  ${printable(toolName).padEnd(TOOL_WIDTH)}  ${outcome}`);
}

/** The full error behind an `INTERNAL_ERROR` result. The client receives none of it (SYS-7). */
export function logInternalError(toolName: string, error: unknown): void {
  console.error(`Internal error in tool ${printable(toolName)}:`, error);
}

// The tool name comes from the client, so it is reduced to printable ASCII on one line before it
// reaches the log: a name with a line break cannot forge a second log line.
function printable(toolName: string): string {
  const safe = toolName.slice(0, MAX_TOOL_NAME_LENGTH).replace(/[^\x21-\x7e]/g, '?');
  return safe === '' ? '(none)' : safe;
}

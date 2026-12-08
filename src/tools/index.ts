import type { ToolDefinition } from './types.js';
import { listParticipantsTool } from './list-participants.js';
import { listFundsTool } from './list-funds.js';
import { createRequestTool } from './create-request.js';
import { approveRequestTool } from './approve-request.js';
import { rejectRequestTool } from './reject-request.js';
import { recordPaymentTool } from './record-payment.js';
import { getRequestTool } from './get-request.js';
import { listRequestsTool } from './list-requests.js';
import { getFundingSummaryTool } from './get-funding-summary.js';

/** The 9 tools, in the order of the tool index in spec/tools/00-common.md. */
export const tools: readonly ToolDefinition[] = [
  listParticipantsTool,
  listFundsTool,
  createRequestTool,
  approveRequestTool,
  rejectRequestTool,
  recordPaymentTool,
  getRequestTool,
  listRequestsTool,
  getFundingSummaryTool,
];

export function findTool(name: string): ToolDefinition | undefined {
  return tools.find((tool) => tool.name === name);
}

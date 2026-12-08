import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { openDatabaseOrExit, resolveDbPath, type Db } from '../db/connection.js';
import { tools as registryTools } from '../tools/index.js';
import type { ToolDefinition } from '../tools/types.js';
import { createToolCallMiddleware, wrapToolHandler } from './pipeline.js';

// The MCP server over stdio (`npm start`). One process serves one staff member, named by STAFF_ID.
// Only tools are exposed: no resources, no prompts. stdout carries protocol messages only; every
// log line goes to stderr (SYS-4).

export interface ServerOptions {
  db: Db;
  tools: readonly ToolDefinition[];
  /** The raw STAFF_ID. Unset, blank or unknown still starts the server; every call then answers 401. */
  staffId: string | undefined;
}

/** The server with `tools` registered behind the pipeline. Not connected to any transport yet. */
export function createServer({ db, tools, staffId }: ServerOptions): McpServer {
  const server = new McpServer({ name: 'community-bridge', version: '0.1.0' });

  // Installed before any tool is registered, so no tool can be reached without steps 1 to 3.
  server.server.use('tools/call', createToolCallMiddleware({ db, tools, staffId }));

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema },
      wrapToolHandler(tool, db),
    );
  }
  return server;
}

async function main(): Promise<void> {
  // Opens the existing database or exits with the "run reset first" message (SYS-3).
  const db = openDatabaseOrExit(resolveDbPath());
  const server = createServer({ db, tools: registryTools, staffId: process.env.STAFF_ID });
  await server.connect(new StdioServerTransport());
}

/** True when this file is the program being run (`tsx src/mcp/server.ts`), not an import. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    console.error('The server could not start:', error);
    process.exit(1);
  });
}

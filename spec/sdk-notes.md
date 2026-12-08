# SDK and library notes

Facts about the pinned versions, each one checked by running code on Node 22 on 2026-12-08. Use these instead of memory: most examples online are for the older v1 SDK.

---

## Packages

| Use                 | Correct (v2)                                   | Wrong (v1, do not use)        |
|---------------------|------------------------------------------------|-------------------------------|
| Server              | `@modelcontextprotocol/server` 2.5.0           | `@modelcontextprotocol/sdk`   |
| Client              | `@modelcontextprotocol/client` 2.5.0           | `@modelcontextprotocol/sdk`   |
| Zod                 | `import * as z from 'zod/v4'` (zod 4.6.7)      |                               |

```ts
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
```

When unsure about an API, read the installed types under `node_modules/@modelcontextprotocol/*/dist/*.d.mts`.

---

## Server

| Fact | Detail |
|------|--------|
| Register a tool | `server.registerTool(name, { description, inputSchema, outputSchema }, handler)` with Zod object schemas |
| Strict input | `z.strictObject({...})` makes the advertised JSON Schema carry `required` and `additionalProperties: false` |
| Success result | `{ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output }` |
| Error result | `{ isError: true, content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body }` reaches the client intact, even though the tool has an `outputSchema` |
| Thrown errors | If a tool handler **throws**, the SDK returns `isError: true` with plain text only and **no** `structuredContent`. Business errors must be caught and returned |
| Listing tools | Works with no identity. Does not pass through the `tools/call` middleware |
| Logging | `console.error` only. Anything on stdout corrupts the protocol |

### Middleware

```ts
server.server.use('tools/call', async (request, ctx, next) => {
  const { name, arguments: rawInput } = request.params;
  // 1. identity  2. role  3. validate rawInput with the tool's own Zod schema
  // return a structured error result here to stop, or:
  return next({ ...request, params: { ...request.params, arguments: parsed } }, ctx);
});
```

| Fact | Detail |
|------|--------|
| When it runs | Before the SDK validates the arguments, so identity and role can be checked first |
| Stopping | Returning a result without calling `next` ends the call with that result |
| Status | The SDK marks `use` as experimental; the version is pinned exactly for this reason |

---

## Client (tests and demo)

```ts
const transport = new StdioClientTransport({
  command: 'npx',
  args: ['tsx', 'src/mcp/server.ts'],
  env: { ...getDefaultEnvironment(), STAFF_ID: 'a_manager_1' },
  stderr: 'ignore',
});
const client = new Client({ name: 'demo', version: '1.0.0' });
await client.connect(transport);                     // this starts the server process

const { tools } = await client.listTools();
const result = await client.callTool({ name: 'approve_request', arguments: { request_id } });
// result.isError, result.structuredContent, result.content
await client.close();                                // this stops the server process
```

| Fact | Detail |
|------|--------|
| Identity | Passed through `env`. One client connection = one server process = one staff member |
| Environment | Start from `getDefaultEnvironment()`, not `process.env`; add `STAFF_ID` and `DB_PATH` explicitly |
| No identity | Omit `STAFF_ID` from `env` |

---

## SQLite (`better-sqlite3` 13.2.0)

```ts
const db = new Database(path);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const approve = db.transaction((id) => { /* read, check, write */ });
approve.immediate(id);                               // BEGIN IMMEDIATE
```

| Fact | Detail |
|------|--------|
| Synchronous | No `await`. A transaction function must not be async |
| Rows changed | `statement.run(...).changes` (0 means the conditional update did not apply) |
| Composite foreign key | Rejects a request whose `(fund_id, nonprofit_id)` pair does not exist in `funds`: `FOREIGN KEY constraint failed` |
| Competing writers | Two separate processes approving $400.00 each against $500.00, with the settings above and `.immediate()`: 20 of 20 rounds gave one success and one "insufficient funds", never a lock error. Committed total was 40000 cents every time |

---

## Tests (`vitest` 5.1.2)

A TypeScript test that starts the server through `StdioClientTransport` and asserts on `structuredContent` runs with `npx vitest run`, with no extra configuration.

---

## Not yet verified

| Item | Note |
|------|------|
| `npm start` as the client's launch command | Only `npx tsx <file>` was run directly |
| `@types/node` version | Checked with 26.x; should be matched to the Node major in use |
| Behaviour on Windows | Everything above was run on Linux |

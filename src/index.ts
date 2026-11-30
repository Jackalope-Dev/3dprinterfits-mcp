#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  LATEST_PROTOCOL_VERSION,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type ServerCapabilities,
} from '@modelcontextprotocol/sdk/types.js';

// This package is a thin stdio<->HTTP bridge to https://3dprinterfits.com/api/mcp,
// the same JSON-RPC endpoint remote MCP clients call directly. Tool, prompt and
// resource definitions live server-side and are fetched on every request, so
// this package never goes stale relative to the live catalog tools and needs no
// republish when a tool is added or changed remotely.
const DEFAULT_MCP_ENDPOINT = 'https://3dprinterfits.com/api/mcp';
const MCP_ENDPOINT =
  process.env.THREEDPRINTERFITS_MCP_URL || DEFAULT_MCP_ENDPOINT;

// The version comes from package.json (bumped by `npm version`), which npm
// always ships next to dist/.
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

const REQUEST_TIMEOUT_MS = 30_000;
const DISCOVERY_TIMEOUT_MS = 5_000;

// Set once the remote answers initialize; sent on later calls as Streamable
// HTTP asks. The remote is stateless, so there is no session id to carry.
let remoteProtocolVersion: string | undefined;

/** A JSON-RPC error from the remote, re-sent to the local client unchanged. */
class RemoteError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

type JsonRpcResponse = {
  id?: unknown;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
};

// The remote answers with plain JSON, but Streamable HTTP lets a server reply
// with an SSE stream instead, so take the JSON-RPC response out of one if it
// ever does.
function parseSse(text: string): JsonRpcResponse | null {
  let found: JsonRpcResponse | null = null;
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      const message = JSON.parse(data) as JsonRpcResponse;
      if (message && ('result' in message || 'error' in message)) {
        found = message;
      }
    } catch {
      // Not JSON; skip the event.
    }
  }
  return found;
}

async function callRemote(
  method: string,
  params?: Record<string, unknown>,
  timeoutMs = REQUEST_TIMEOUT_MS,
) {
  // The stdio side negotiates the protocol with the local client (via the
  // SDK); this leg is a stateless JSON-RPC call. Mcp-Method / Mcp-Name mirror
  // the body, as Streamable HTTP asks.
  const name =
    typeof params?.name === 'string'
      ? params.name
      : typeof params?.uri === 'string'
        ? params.uri
        : undefined;
  const response = await fetch(MCP_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': `3dprinterfits-mcp/${version}`,
      'Mcp-Method': method,
      ...(name ? { 'Mcp-Name': name } : {}),
      ...(remoteProtocolVersion
        ? { 'MCP-Protocol-Version': remoteProtocolVersion }
        : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  let data: JsonRpcResponse | null = null;
  if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
    data = parseSse(text);
  } else {
    try {
      data = JSON.parse(text) as JsonRpcResponse;
    } catch {
      data = null;
    }
  }

  if (!data || (!('result' in data) && !data.error)) {
    throw new Error(
      `3D Printer Fits returned HTTP ${response.status} with no JSON-RPC body.`,
    );
  }

  if (data.error) {
    throw new RemoteError(
      Number.isSafeInteger(data.error.code) ? (data.error.code as number) : -32603,
      data.error.message || 'Remote MCP request failed.',
      data.error.data,
    );
  }

  return data.result;
}

/**
 * Asks the remote what it serves, so the bridge offers the same features
 * (tools, and prompts or resources once the remote advertises them) and passes
 * its instructions on. listChanged and subscribe are dropped: a stateless
 * HTTP leg has no channel to relay those notifications over.
 */
async function discoverRemote(): Promise<{
  capabilities: ServerCapabilities;
  instructions?: string;
}> {
  try {
    const result = await callRemote(
      'initialize',
      {
        protocolVersion: LATEST_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: '3dprinterfits-mcp', version },
      },
      DISCOVERY_TIMEOUT_MS,
    );
    if (typeof result?.protocolVersion === 'string') {
      remoteProtocolVersion = result.protocolVersion;
    }
    const remote = (result?.capabilities ?? {}) as ServerCapabilities;
    const capabilities: ServerCapabilities = { tools: {} };
    if (remote.prompts) capabilities.prompts = {};
    if (remote.resources) capabilities.resources = {};
    return {
      capabilities,
      instructions:
        typeof result?.instructions === 'string'
          ? result.instructions
          : undefined,
    };
  } catch (error: any) {
    // Start anyway with tools only; each call retries the remote.
    console.error(
      `Could not reach ${MCP_ENDPOINT} at startup (${error?.message || error}); serving tools only.`,
    );
    return { capabilities: { tools: {} } };
  }
}

async function createServer() {
  const { capabilities, instructions } = await discoverRemote();
  const server = new Server(
    { name: '3dprinterfits-mcp', version },
    { capabilities, ...(instructions ? { instructions } : {}) },
  );

  server.setRequestHandler(ListToolsRequestSchema, async (request) => {
    return await callRemote('tools/list', request.params);
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return await callRemote('tools/call', request.params);
    } catch (error: any) {
      return {
        content: [
          {
            type: 'text',
            text: `Error calling 3D Printer Fits: ${error.message}`,
          },
        ],
        isError: true,
      };
    }
  });

  if (capabilities.prompts) {
    server.setRequestHandler(ListPromptsRequestSchema, async (request) => {
      return await callRemote('prompts/list', request.params);
    });
    server.setRequestHandler(GetPromptRequestSchema, async (request) => {
      return await callRemote('prompts/get', request.params);
    });
  }

  if (capabilities.resources) {
    server.setRequestHandler(ListResourcesRequestSchema, async (request) => {
      return await callRemote('resources/list', request.params);
    });
    server.setRequestHandler(
      ListResourceTemplatesRequestSchema,
      async (request) => {
        return await callRemote('resources/templates/list', request.params);
      },
    );
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      return await callRemote('resources/read', request.params);
    });
  }

  return server;
}

// --- CLI mode -----------------------------------------------------------
// With no subcommand this package runs as the MCP stdio server above (the
// npx 3dprinterfits-mcp behavior most clients expect). Passed a subcommand, it
// instead calls the same remote tools from a shell, with no MCP client:
// `npx 3dprinterfits-mcp call get_printer '{"printerId":"bambu-lab-p1s"}'`.

const CLI_COMMANDS = ['tools', 'call', 'help'] as const;
type CliCommand = (typeof CLI_COMMANDS)[number];

function isCliCommand(value: string): value is CliCommand {
  return (CLI_COMMANDS as readonly string[]).includes(value);
}

function printHelp() {
  console.log(`3dprinterfits-mcp ${version} - MCP server and CLI for 3dprinterfits.com

Usage:
  3dprinterfits-mcp                         Run as an MCP stdio server (default)
  3dprinterfits-mcp tools                   List the tools and their input schemas
  3dprinterfits-mcp call <tool> [json]      Call one tool with JSON arguments
  3dprinterfits-mcp help                    Show this help

Environment:
  THREEDPRINTERFITS_MCP_URL   Override the MCP endpoint (default ${DEFAULT_MCP_ENDPOINT})

Endpoint in use: ${MCP_ENDPOINT}
Docs: https://3dprinterfits.com/mcp`);
}

async function runCli(command: CliCommand, args: string[]) {
  switch (command) {
    case 'help': {
      printHelp();
      return;
    }
    case 'tools': {
      console.log(JSON.stringify(await callRemote('tools/list'), null, 2));
      return;
    }
    case 'call': {
      const [name, rawArgs] = args;
      if (!name) {
        console.error('Usage: 3dprinterfits-mcp call <tool> [json]');
        process.exit(1);
      }
      let toolArgs: unknown = {};
      if (rawArgs) {
        try {
          toolArgs = JSON.parse(rawArgs);
        } catch {
          console.error(`Arguments must be JSON, got: ${rawArgs}`);
          process.exit(1);
        }
      }
      const result = await callRemote('tools/call', {
        name,
        arguments: toolArgs,
      });
      console.log(JSON.stringify(result, null, 2));
      if (result?.isError) process.exit(1);
      return;
    }
  }
}

async function main() {
  const [maybeCommand, ...rest] = process.argv.slice(2);

  if (maybeCommand && isCliCommand(maybeCommand)) {
    try {
      await runCli(maybeCommand, rest);
    } catch (error: any) {
      console.error(error?.message || String(error));
      process.exit(1);
    }
    return;
  }

  if (maybeCommand === '--help' || maybeCommand === '-h') {
    printHelp();
    return;
  }

  if (maybeCommand === '--version' || maybeCommand === '-v') {
    console.log(version);
    return;
  }

  if (maybeCommand) {
    console.error(
      `Unknown command "${maybeCommand}". Run "3dprinterfits-mcp help" for usage.`,
    );
    process.exit(1);
  }

  const server = await createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `3D Printer Fits MCP Server running on stdio (proxying ${MCP_ENDPOINT})`,
  );
}

main().catch((error) => {
  console.error('Server error:', error);
  process.exit(1);
});

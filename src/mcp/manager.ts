import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { LIMITS } from '../config.js';
import type { Connector } from '../types.js';
import type { ToolDef } from '../llm/portkey.js';
import { BUILTIN_TOOLS, isBuiltin, runBuiltin } from './builtins.js';

/**
 * Acts as an MCP *client* to every configured source. Connects, discovers tools,
 * and exposes them to the LLM as OpenAI-format tool definitions with namespaced
 * names (`<connector>__<tool>`) so calls route back to the right server.
 */

interface ConnectedServer {
  connector: Connector;
  client: Client;
  close: () => Promise<void>;
}

interface ToolRoute {
  connectorId: string | null; // null => builtin
  toolName: string;
  connectorName: string;
}

export interface ConnectResult {
  connected: { id: string; name: string; toolCount: number }[];
  failed: { id: string; name: string; error: string }[];
}

function sanitizeFnName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
}

/** Make a JSON Schema that Bedrock/Anthropic will accept as tool parameters. */
function normalizeSchema(input: unknown): Record<string, unknown> {
  const schema = (input && typeof input === 'object' ? { ...(input as any) } : {}) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  if (schema.type !== 'object') {
    return { type: 'object', properties: schema.properties ?? {}, ...(schema.required ? { required: schema.required } : {}) };
  }
  if (!schema.properties) schema.properties = {};
  return schema;
}

export class McpManager {
  private servers: ConnectedServer[] = [];
  private tools: ToolDef[] = [];
  private routes = new Map<string, ToolRoute>();

  /** Connect to all enabled connectors. Failures are recorded, not thrown. */
  async connect(connectors: Connector[]): Promise<ConnectResult> {
    const result: ConnectResult = { connected: [], failed: [] };
    const used = new Set<string>();

    // Builtins are always present.
    for (const t of BUILTIN_TOOLS) {
      this.tools.push(t);
      this.routes.set(t.function.name, {
        connectorId: null,
        toolName: t.function.name,
        connectorName: 'builtin',
      });
      used.add(t.function.name);
    }

    for (const connector of connectors.filter((c) => c.enabled)) {
      try {
        const { client, close } = await this.openClient(connector);
        const listed = await client.listTools();
        const toolList = listed.tools ?? [];
        for (const tool of toolList) {
          const base = sanitizeFnName(`${connector.kind}_${tool.name}`);
          let fnName = base;
          let i = 1;
          while (used.has(fnName)) fnName = `${base.slice(0, 56)}_${i++}`;
          used.add(fnName);

          this.routes.set(fnName, {
            connectorId: connector.id,
            toolName: tool.name,
            connectorName: connector.name,
          });
          this.tools.push({
            type: 'function',
            function: {
              name: fnName,
              description: `[${connector.name}] ${tool.description ?? tool.name}`,
              parameters: normalizeSchema((tool as any).inputSchema),
            },
          });
        }
        this.servers.push({ connector, client, close });
        result.connected.push({ id: connector.id, name: connector.name, toolCount: toolList.length });
      } catch (err: any) {
        result.failed.push({
          id: connector.id,
          name: connector.name,
          error: err?.message || String(err),
        });
      }
    }
    return result;
  }

  private async openClient(connector: Connector): Promise<{ client: Client; close: () => Promise<void> }> {
    const client = new Client({ name: 'brain-as-a-service', version: '0.1.0' }, { capabilities: {} });
    const t = connector.transport;

    if (t.type === 'stdio') {
      const transport = new StdioClientTransport({
        command: t.command,
        args: t.args,
        env: { ...(process.env as Record<string, string>), ...t.env },
      });
      await client.connect(transport);
      return { client, close: async () => void (await transport.close()) };
    }

    if (t.type === 'http') {
      const transport = new StreamableHTTPClientTransport(new URL(t.url), {
        requestInit: { headers: t.headers },
      });
      await client.connect(transport);
      return { client, close: async () => void (await transport.close()) };
    }

    // sse
    const transport = new SSEClientTransport(new URL(t.url), {
      requestInit: { headers: t.headers },
    });
    await client.connect(transport);
    return { client, close: async () => void (await transport.close()) };
  }

  /** All tools (builtins + connector tools) as OpenAI tool defs. */
  getTools(): ToolDef[] {
    return this.tools;
  }

  hasTools(): boolean {
    return this.tools.length > 0;
  }

  /** Execute a tool call by its namespaced function name. Returns text result. */
  async callTool(fnName: string, args: Record<string, unknown>): Promise<string> {
    const route = this.routes.get(fnName);
    if (!route) return `Error: unknown tool "${fnName}".`;

    try {
      if (route.connectorId === null && isBuiltin(route.toolName)) {
        const text = await runBuiltin(route.toolName, args);
        return truncate(text);
      }
      const server = this.servers.find((s) => s.connector.id === route.connectorId);
      if (!server) return `Error: connector for "${fnName}" is not connected.`;

      const res: any = await server.client.callTool({ name: route.toolName, arguments: args });
      const text = extractText(res);
      const prefix = res?.isError ? '[tool reported an error] ' : '';
      return truncate(prefix + text);
    } catch (err: any) {
      return `Error calling ${fnName}: ${err?.message || String(err)}`;
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.servers.map((s) => s.close()));
    this.servers = [];
  }
}

function extractText(res: any): string {
  const content = res?.content;
  if (Array.isArray(content)) {
    return content
      .map((c: any) => {
        if (c?.type === 'text') return c.text;
        if (c?.type === 'resource' && c.resource?.text) return c.resource.text;
        return c?.text ?? JSON.stringify(c);
      })
      .join('\n')
      .trim();
  }
  if (typeof res === 'string') return res;
  return JSON.stringify(res);
}

function truncate(text: string): string {
  if (text.length <= LIMITS.toolResultChars) return text;
  return text.slice(0, LIMITS.toolResultChars) + `\n…[truncated ${text.length - LIMITS.toolResultChars} chars]`;
}

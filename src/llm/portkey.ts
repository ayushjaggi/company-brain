import { Portkey } from 'portkey-ai';
import { LIMITS } from '../config.js';
import type { LlmConfig } from '../types.js';

/**
 * The one and only place we talk to an LLM. Claude is reached through Portkey,
 * which routes to Amazon Bedrock using the owner's virtual key. Because Portkey
 * speaks the OpenAI wire format, the rest of the system uses OpenAI-shaped
 * messages and tool calls regardless of the model underneath.
 */

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: Role;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type ToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | { type: 'function'; function: { name: string } };

export interface CompleteArgs {
  messages: ChatMessage[];
  tools?: ToolDef[];
  toolChoice?: ToolChoice;
  maxTokens?: number;
}

export class LlmClient {
  private client: Portkey;
  private model: string;
  private defaultMaxTokens: number;

  constructor(cfg: LlmConfig) {
    const opts: Record<string, unknown> = { apiKey: cfg.portkeyApiKey };
    if (cfg.virtualKey) opts.virtualKey = cfg.virtualKey;
    if (cfg.config) opts.config = cfg.config;
    if (cfg.baseURL) opts.baseURL = cfg.baseURL;
    this.client = new Portkey(opts as any);
    this.model = cfg.model;
    this.defaultMaxTokens = cfg.maxTokens ?? LIMITS.maxTokens;
  }

  async complete(args: CompleteArgs): Promise<ChatMessage> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: args.messages,
      max_tokens: args.maxTokens ?? this.defaultMaxTokens,
    };
    if (args.tools && args.tools.length > 0) {
      body.tools = args.tools;
      body.tool_choice = args.toolChoice ?? 'auto';
    }

    const res: any = await this.client.chat.completions.create(body as any);
    const choice = res?.choices?.[0]?.message;
    if (!choice) {
      throw new Error('LLM returned no message. Check Portkey credentials / model id.');
    }
    return {
      role: 'assistant',
      content: typeof choice.content === 'string' ? choice.content : choice.content ?? null,
      tool_calls: choice.tool_calls,
    };
  }

  /** A lightweight call to confirm credentials before running a long synthesis. */
  async healthcheck(): Promise<void> {
    await this.complete({
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      maxTokens: 16,
    });
  }
}

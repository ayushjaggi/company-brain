import type { LlmClient, ChatMessage, ToolDef, ToolChoice } from '../llm/portkey.js';
import type { McpManager } from '../mcp/manager.js';

/** Streamed progress events from an agentic loop. */
export type AgentEvent =
  | { type: 'status'; message: string }
  | { type: 'assistant'; text: string }
  | { type: 'tool_call'; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; name: string; preview: string }
  | { type: 'captured'; name: string }
  | { type: 'error'; message: string };

export interface LoopOptions {
  llm: LlmClient;
  mcp: McpManager;
  messages: ChatMessage[]; // mutated in place
  tools: ToolDef[];
  maxRounds: number;
  maxTokens?: number;
  /** If the model calls this tool, stop and return its raw arguments. */
  captureToolName?: string;
  onEvent?: (e: AgentEvent) => void;
}

export interface LoopResult {
  finalText: string;
  capturedArgs?: string;
  rounds: number;
  toolCalls: number;
}

function preview(text: string, n = 240): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > n ? oneLine.slice(0, n) + '…' : oneLine;
}

/**
 * Core agentic loop shared by synthesis and chat. Repeatedly asks the model,
 * executes any tool calls through the MCP manager, and feeds results back until
 * the model stops calling tools, calls the capture tool, or we hit maxRounds.
 */
export async function runAgentLoop(opts: LoopOptions): Promise<LoopResult> {
  const { llm, mcp, messages, tools, maxRounds, maxTokens, captureToolName, onEvent } = opts;
  let toolCalls = 0;
  let finalText = '';

  for (let round = 0; round < maxRounds; round++) {
    const choice: ToolChoice = tools.length ? 'auto' : 'none';
    const msg = await llm.complete({ messages, tools, toolChoice: choice, maxTokens });
    messages.push(msg);

    if (msg.content && msg.content.trim()) {
      finalText = msg.content;
      onEvent?.({ type: 'assistant', text: msg.content });
    }

    const calls = msg.tool_calls ?? [];
    if (calls.length === 0) {
      return { finalText, rounds: round + 1, toolCalls };
    }

    for (const call of calls) {
      const name = call.function.name;
      let args: Record<string, unknown> = {};
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        args = {};
      }

      if (captureToolName && name === captureToolName) {
        onEvent?.({ type: 'captured', name });
        // Acknowledge the tool call so message history stays well-formed.
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name,
          content: 'received',
        });
        return {
          finalText,
          capturedArgs: call.function.arguments || '{}',
          rounds: round + 1,
          toolCalls,
        };
      }

      toolCalls++;
      onEvent?.({ type: 'tool_call', name, args });
      const result = await mcp.callTool(name, args);
      onEvent?.({ type: 'tool_result', name, preview: preview(result) });
      messages.push({ role: 'tool', tool_call_id: call.id, name, content: result });
    }
  }

  onEvent?.({ type: 'status', message: `Reached max rounds (${maxRounds}).` });
  return { finalText, rounds: maxRounds, toolCalls };
}

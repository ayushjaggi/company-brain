import { LIMITS } from '../config.js';
import { LlmClient, type ChatMessage } from '../llm/portkey.js';
import { McpManager } from '../mcp/manager.js';
import { LlmConfigSchema, type Brain, type LlmConfig } from '../types.js';
import { runAgentLoop, type AgentEvent } from '../synthesis/agent.js';
import { buildChatSystemPrompt } from '../synthesis/prompts.js';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatResult {
  answer: string;
  trace: { name: string; preview: string }[];
}

/**
 * Answer a question against a brain: the compiled artifacts are in the system
 * prompt; live MCP tools are available for fresh/specific lookups. Connects to
 * MCP for the duration of the turn and tears it down after.
 */
export async function chatWithBrain(
  brain: Brain,
  llmCfg: LlmConfig,
  history: ChatTurn[],
  message: string,
): Promise<ChatResult> {
  const llm = new LlmClient(LlmConfigSchema.parse(llmCfg));
  const mcp = new McpManager();
  const trace: { name: string; preview: string }[] = [];

  try {
    await mcp.connect(brain.connectors);

    const messages: ChatMessage[] = [
      { role: 'system', content: buildChatSystemPrompt(brain) },
      ...history.map((h) => ({ role: h.role, content: h.content }) as ChatMessage),
      { role: 'user', content: message },
    ];

    const onEvent = (e: AgentEvent) => {
      if (e.type === 'tool_result') trace.push({ name: e.name, preview: e.preview });
    };

    const result = await runAgentLoop({
      llm,
      mcp,
      messages,
      tools: mcp.getTools(),
      maxRounds: LIMITS.chatRounds,
      maxTokens: LIMITS.maxTokens,
      onEvent,
    });

    return { answer: result.finalText || '(no answer produced)', trace };
  } finally {
    await mcp.close();
  }
}

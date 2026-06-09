import { LIMITS } from '../config.js';
import { LlmClient, type ChatMessage } from '../llm/portkey.js';
import { McpManager } from '../mcp/manager.js';
import { LlmConfigSchema, type Brain, type LlmConfig, type SynthesizedBrain } from '../types.js';
import { runAgentLoop, type AgentEvent } from './agent.js';
import { buildSynthesisSystemPrompt } from './prompts.js';
import { SUBMIT_SYNTHESIS_TOOL, parseSynthesis } from './schema.js';

export interface SynthesisResult {
  doc: SynthesizedBrain;
  stats: { rounds: number; toolCalls: number; connectorsConnected: string[] };
}

/**
 * Run a full brain synthesis: connect to the MCP sources, let Claude explore
 * them agentically, and capture the structured brain via submit_synthesis.
 * The LLM config (Claude via Portkey -> Bedrock) is supplied by the caller from
 * global settings. Emits progress events for streaming. Always closes MCP.
 */
export async function synthesizeBrain(
  brain: Brain,
  llmCfg: LlmConfig,
  onEvent: (e: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<SynthesisResult> {
  const llm = new LlmClient(LlmConfigSchema.parse(llmCfg));

  onEvent({ type: 'status', message: 'Verifying Portkey / Bedrock credentials…' });
  await llm.healthcheck();

  const mcp = new McpManager();
  try {
    onEvent({ type: 'status', message: 'Connecting to MCP sources…' });
    const conn = await mcp.connect(brain.connectors);
    for (const c of conn.connected) {
      onEvent({ type: 'status', message: `Connected: ${c.name} (${c.toolCount} tools).` });
    }
    for (const f of conn.failed) {
      onEvent({ type: 'error', message: `Could not connect ${f.name}: ${f.error}` });
    }

    const tools = [...mcp.getTools(), SUBMIT_SYNTHESIS_TOOL];
    const messages: ChatMessage[] = [
      { role: 'system', content: buildSynthesisSystemPrompt(brain) },
      {
        role: 'user',
        content:
          'Build the brain now. Explore the connected sources and the seed links, ' +
          'then call submit_synthesis with the complete, evidence-cited result.',
      },
    ];

    onEvent({ type: 'status', message: 'Exploring sources and synthesizing…' });
    let result = await runAgentLoop({
      llm,
      mcp,
      messages,
      tools,
      maxRounds: LIMITS.synthesisRounds,
      maxTokens: LIMITS.maxTokens,
      captureToolName: SUBMIT_SYNTHESIS_TOOL.function.name,
      onEvent: (e) => {
        if (signal?.aborted) throw new Error('aborted');
        onEvent(e);
      },
    });

    // If the model stopped without submitting, force the structured call once.
    if (!result.capturedArgs) {
      onEvent({ type: 'status', message: 'Forcing final synthesis…' });
      messages.push({
        role: 'user',
        content:
          'Now call submit_synthesis with everything you have gathered so far. ' +
          'Include open questions for anything you could not determine.',
      });
      result = await runAgentLoop({
        llm,
        mcp,
        messages,
        tools,
        maxRounds: 2,
        maxTokens: LIMITS.synthesisMaxTokens,
        captureToolName: SUBMIT_SYNTHESIS_TOOL.function.name,
        onEvent,
      });
    }

    const doc = parseSynthesis(result.capturedArgs ?? '{}');
    onEvent({ type: 'status', message: 'Brain compiled.' });
    return {
      doc,
      stats: {
        rounds: result.rounds,
        toolCalls: result.toolCalls,
        connectorsConnected: conn.connected.map((c) => c.name),
      },
    };
  } finally {
    await mcp.close();
  }
}

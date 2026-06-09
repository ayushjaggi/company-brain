import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { store } from './store/jsonStore.js';
import { settings } from './store/settingsStore.js';
import { renderBrainMarkdown } from './synthesis/prompts.js';
import { chatWithBrain } from './chat/chat.js';
import type { SynthesizedBrain } from './types.js';

/**
 * Exposes a single synthesized brain AS an MCP server (stdio). This is the
 * symmetry of the product: brains consume MCP sources, and are themselves
 * consumed over MCP by any agent (Claude Code/Desktop, etc.).
 *
 *   npm run brain-mcp -- <brainId>
 *
 * IMPORTANT: stdout is the MCP protocol channel — only log to stderr.
 */

const log = (...a: unknown[]) => console.error('[brain-mcp]', ...a);

function text(s: string) {
  return { content: [{ type: 'text' as const, text: s }] };
}

/** Tiny keyword search across the compiled artifacts. */
function searchBrain(doc: SynthesizedBrain, query: string): string {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (s: string) => terms.reduce((n, t) => (s.toLowerCase().includes(t) ? n + 1 : n), 0);
  const hits: { score: number; line: string }[] = [];

  for (const e of doc.expertise) hits.push({ score: score(`${e.topic} ${e.notes}`), line: `Expertise: ${e.topic} (${e.level}) — ${e.notes} [${e.evidence.join('; ')}]` });
  for (const w of doc.keyWork) hits.push({ score: score(`${w.title} ${w.summary}`), line: `Work: ${w.title} — ${w.summary} ${w.url} [${w.evidence.join('; ')}]` });
  for (const s of doc.systems) hits.push({ score: score(`${s.name} ${s.description}`), line: `System: ${s.name} (${s.role}) — ${s.description} [${s.evidence.join('; ')}]` });
  for (const p of doc.procedures) hits.push({ score: score(`${p.name} ${p.whenToUse} ${p.steps.join(' ')}`), line: `Procedure: ${p.name} — ${p.whenToUse}` });
  for (const f of doc.faq) hits.push({ score: score(`${f.question} ${f.answer}`), line: `FAQ: ${f.question} -> ${f.answer}` });

  const ranked = hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  return ranked.length ? ranked.map((h) => `- ${h.line}`).join('\n') : 'No matching compiled knowledge. Try brain_ask for a live answer.';
}

async function main() {
  const brainId = process.argv[2];
  if (!brainId) {
    log('Usage: npm run brain-mcp -- <brainId>');
    process.exit(1);
  }
  await store.init();
  await settings.init();
  const brain = store.get(brainId);
  if (!brain) {
    log(`Brain ${brainId} not found.`);
    process.exit(1);
  }
  const llm = settings.getLlm();

  const server = new McpServer({ name: `brain-${brain.name}`, version: '0.1.0' });

  server.tool('brain_get_profile', 'Get the full compiled brain (profile, expertise, systems, work, procedures, FAQ).', {}, async () => {
    if (!brain.brainDoc) return text('This brain has not been synthesized yet.');
    return text(renderBrainMarkdown(brain.brainDoc));
  });

  server.tool('brain_search', 'Search the compiled brain knowledge by keyword.', { query: z.string().describe('search terms') }, async ({ query }) => {
    if (!brain.brainDoc) return text('This brain has not been synthesized yet.');
    return text(searchBrain(brain.brainDoc, query));
  });

  server.tool('brain_ask', 'Ask the brain a question. Uses compiled knowledge plus live connected sources to answer with citations.', { question: z.string().describe('your question') }, async ({ question }) => {
    if (!llm?.portkeyApiKey || !llm?.model) {
      return text('No Portkey credential configured. Connect Portkey in the web app first.');
    }
    const { answer, trace } = await chatWithBrain(brain, llm, [], question);
    const used = trace.length ? `\n\n(sources consulted: ${trace.map((t) => t.name).join(', ')})` : '';
    return text(answer + used);
  });

  await server.connect(new StdioServerTransport());
  log(`Serving brain "${brain.name}" (${brainId}) over stdio.`);
}

main().catch((err) => {
  log('fatal:', err?.message || err);
  process.exit(1);
});

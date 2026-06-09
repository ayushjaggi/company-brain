import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import cors from '@fastify/cors';
import { PORT, PUBLIC_DIR, LLM_DEFAULTS } from '../config.js';
import { store } from '../store/jsonStore.js';
import { settings } from '../store/settingsStore.js';
import {
  BrainTypeSchema,
  ConnectorSchema,
  LlmConfigSchema,
  type Brain,
  type Connector,
  type LlmConfig,
} from '../types.js';
import { PRESET_LIST } from '../mcp/connectors.js';
import { LlmClient } from '../llm/portkey.js';
import { synthesizeBrain } from '../synthesis/engine.js';
import { renderBrainMarkdown } from '../synthesis/prompts.js';
import { chatWithBrain, type ChatTurn } from '../chat/chat.js';

/* ----------------------------- serialization ----------------------------- */

function redactBrain(brain: Brain) {
  return {
    id: brain.id,
    name: brain.name,
    type: brain.type,
    subject: brain.subject,
    connectors: brain.connectors,
    lastSynthesizedAt: brain.lastSynthesizedAt,
    lastSynthesisStats: brain.lastSynthesisStats,
    createdAt: brain.createdAt,
    updatedAt: brain.updatedAt,
    brainMarkdown: brain.brainDoc ? renderBrainMarkdown(brain.brainDoc) : '',
  };
}

/** Merge incoming LLM config over existing, preserving the secret when blank. */
function mergeLlm(existing: LlmConfig | undefined, incoming: any): LlmConfig | undefined {
  const merged: any = { ...(existing ?? {}) };
  if (incoming) {
    if (incoming.model !== undefined) merged.model = incoming.model;
    if (incoming.baseURL !== undefined) merged.baseURL = incoming.baseURL || undefined;
    if (incoming.maxTokens) merged.maxTokens = Number(incoming.maxTokens);
    if (incoming.config !== undefined) merged.config = incoming.config || undefined;
    if (incoming.virtualKey !== undefined) merged.virtualKey = incoming.virtualKey || undefined;
    // Secret: only overwrite when a non-empty value is supplied.
    if (incoming.portkeyApiKey) merged.portkeyApiKey = incoming.portkeyApiKey;
  }
  return merged.portkeyApiKey || merged.model ? (merged as LlmConfig) : undefined;
}

function redactLlm(llm: LlmConfig | undefined) {
  if (!llm) return null;
  return {
    model: llm.model,
    baseURL: llm.baseURL ?? '',
    config: llm.config ?? '',
    maxTokens: llm.maxTokens,
    virtualKey: llm.virtualKey ?? '',
    portkeyApiKeySet: Boolean(llm.portkeyApiKey),
  };
}

const llmReady = (llm: LlmConfig | undefined): llm is LlmConfig =>
  Boolean(llm?.portkeyApiKey && llm?.model);

function normalizeConnectors(input: any): Connector[] {
  if (!Array.isArray(input)) return [];
  return input.map((c) => ConnectorSchema.parse({ ...c, id: c.id || randomUUID() }));
}

/* --------------------------------- SSE ----------------------------------- */

function openSse(reply: FastifyReply) {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  return {
    send: (event: unknown) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`),
    end: () => reply.raw.end(),
  };
}

/* -------------------------------- server --------------------------------- */

export async function buildServer() {
  const app = Fastify({ logger: { level: 'warn' } });
  await app.register(cors, { origin: true });
  await app.register(fastifyStatic, { root: PUBLIC_DIR, prefix: '/' });

  // Detailed integration guide.
  app.get('/docs', (_req, reply) => reply.sendFile('docs.html'));

  // Defaults to prefill the Portkey modal + connector presets.
  app.get('/api/defaults', async () => ({
    llm: { model: LLM_DEFAULTS.model, virtualKey: LLM_DEFAULTS.virtualKey },
    presets: PRESET_LIST,
  }));

  /* ------------------------------ settings ------------------------------- */
  // The Portkey/Bedrock credential is global: enter once, every brain uses it.
  app.get('/api/settings', async () => ({
    llm: redactLlm(settings.getLlm()),
    configured: llmReady(settings.getLlm()),
  }));

  app.put('/api/settings', async (req, reply) => {
    let llm: LlmConfig | undefined;
    try {
      llm = mergeLlm(settings.getLlm(), (req.body as any)?.llm);
      if (llmReady(llm)) LlmConfigSchema.parse(llm); // validate when complete
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
    await settings.setLlm(llm);
    return { llm: redactLlm(settings.getLlm()), configured: llmReady(settings.getLlm()) };
  });

  // Test a credential (provided or stored) with a tiny round-trip to Bedrock.
  app.post('/api/settings/test', async (req, reply) => {
    let llm: LlmConfig | undefined;
    try {
      llm = mergeLlm(settings.getLlm(), (req.body as any)?.llm);
    } catch (err: any) {
      return reply.code(400).send({ ok: false, error: err.message });
    }
    if (!llmReady(llm)) return reply.code(400).send({ ok: false, error: 'Portkey key and model required.' });
    try {
      await new LlmClient(llm).healthcheck();
      return { ok: true };
    } catch (err: any) {
      return reply.code(200).send({ ok: false, error: err?.message || String(err) });
    }
  });

  /* ------------------------------- brains -------------------------------- */
  app.get('/api/brains', async () => store.list().map(redactBrain));

  app.post('/api/brains', async (req, reply) => {
    const body = req.body as any;
    const name = String(body?.name || '').trim();
    if (!name) return reply.code(400).send({ error: 'name is required' });
    const type = BrainTypeSchema.parse(body?.type || 'individual');
    const brain = await store.create({
      name,
      type,
      subject: {
        description: String(body?.subject?.description || ''),
        identities: body?.subject?.identities || {},
        links: Array.isArray(body?.subject?.links) ? body.subject.links : [],
      },
      connectors: normalizeConnectors(body?.connectors),
    });
    return reply.code(201).send(redactBrain(brain));
  });

  app.get('/api/brains/:id', async (req, reply) => {
    const brain = store.get((req.params as any).id);
    if (!brain) return reply.code(404).send({ error: 'not found' });
    return redactBrain(brain);
  });

  app.put('/api/brains/:id', async (req, reply) => {
    const id = (req.params as any).id;
    const existing = store.get(id);
    if (!existing) return reply.code(404).send({ error: 'not found' });
    const body = req.body as any;

    let connectors: Connector[];
    try {
      connectors = body?.connectors !== undefined ? normalizeConnectors(body.connectors) : existing.connectors;
    } catch (err: any) {
      return reply.code(400).send({ error: `invalid connector: ${err.message}` });
    }

    const updated = await store.update(id, {
      name: body?.name ? String(body.name).trim() : existing.name,
      type: body?.type ? BrainTypeSchema.parse(body.type) : existing.type,
      subject: {
        description: String(body?.subject?.description ?? existing.subject.description ?? ''),
        identities: body?.subject?.identities ?? existing.subject.identities ?? {},
        links: Array.isArray(body?.subject?.links) ? body.subject.links : existing.subject.links ?? [],
      },
      connectors,
    });
    return redactBrain(updated!);
  });

  app.delete('/api/brains/:id', async (req, reply) => {
    const ok = await store.remove((req.params as any).id);
    return ok ? { ok: true } : reply.code(404).send({ error: 'not found' });
  });

  // Synthesis: streamed over SSE. Uses the global Portkey credential.
  app.get('/api/brains/:id/synthesize', async (req, reply) => {
    const brain = store.get((req.params as any).id);
    if (!brain) return reply.code(404).send({ error: 'not found' });

    const sse = openSse(reply);
    const controller = new AbortController();
    req.raw.on('close', () => controller.abort());

    const llm = settings.getLlm();
    if (!llmReady(llm)) {
      sse.send({ type: 'error', message: 'Connect Portkey first (top-left in the app).' });
      sse.send({ type: 'fatal' });
      return sse.end();
    }

    try {
      const { doc, stats } = await synthesizeBrain(brain, llm, (e) => sse.send(e), controller.signal);
      await store.update(brain.id, {
        brainDoc: doc,
        lastSynthesizedAt: new Date().toISOString(),
        lastSynthesisStats: stats,
      });
      const saved = store.get(brain.id)!;
      sse.send({ type: 'done', brain: redactBrain(saved) });
    } catch (err: any) {
      sse.send({ type: 'error', message: err?.message || String(err) });
      sse.send({ type: 'fatal' });
    } finally {
      sse.end();
    }
  });

  app.post('/api/brains/:id/chat', async (req, reply) => {
    const brain = store.get((req.params as any).id);
    if (!brain) return reply.code(404).send({ error: 'not found' });
    const llm = settings.getLlm();
    if (!llmReady(llm)) return reply.code(400).send({ error: 'Connect Portkey first.' });

    const body = req.body as any;
    const message = String(body?.message || '').trim();
    if (!message) return reply.code(400).send({ error: 'message is required' });
    const history: ChatTurn[] = Array.isArray(body?.history)
      ? body.history
          .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && h.content)
          .slice(-10)
      : [];
    try {
      return await chatWithBrain(brain, llm, history, message);
    } catch (err: any) {
      return reply.code(500).send({ error: err?.message || String(err) });
    }
  });

  return app;
}

export async function start() {
  await store.init();
  await settings.init();
  const app = await buildServer();
  await app.listen({ port: PORT, host: '0.0.0.0' });
  // eslint-disable-next-line no-console
  console.log(`\n  Brain-as-a-Service running →  http://localhost:${PORT}\n`);
}

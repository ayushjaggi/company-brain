import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Repo root (one level up from src/). */
export const ROOT = path.resolve(__dirname, '..');

/** Where brain config + synthesized artifacts are persisted. */
export const DATA_DIR = process.env.BRAIN_DATA_DIR
  ? path.resolve(process.env.BRAIN_DATA_DIR)
  : path.join(ROOT, 'data');

/** Static web UI. */
export const PUBLIC_DIR = path.join(ROOT, 'public');

export const PORT = Number(process.env.PORT || 8787);

/**
 * Convenience defaults surfaced to the UI when creating a brain. Each brain
 * ultimately stores its own LLM config; these just prefill the form.
 */
export const LLM_DEFAULTS = {
  portkeyApiKey: process.env.PORTKEY_API_KEY || '',
  virtualKey: process.env.PORTKEY_VIRTUAL_KEY || '',
  model: process.env.PORTKEY_MODEL || 'anthropic.claude-3-5-sonnet-20241022-v2:0',
};

/** Hard limits that keep agentic loops and token usage bounded. */
export const LIMITS = {
  /** Max rounds of (model -> tool calls -> results) during synthesis. */
  synthesisRounds: 22,
  /** Max rounds during a single chat turn. */
  chatRounds: 8,
  /** Characters of a single tool result we feed back to the model. */
  toolResultChars: 6000,
  /** Default completion token budget. */
  maxTokens: 4096,
  /** Larger budget for the final structured synthesis call. */
  synthesisMaxTokens: 8192,
  /** Cap on bytes fetched by the builtin fetch_url tool. */
  fetchUrlBytes: 200_000,
};

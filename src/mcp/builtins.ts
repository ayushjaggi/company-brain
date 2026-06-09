import { LIMITS } from '../config.js';
import type { ToolDef } from '../llm/portkey.js';

/**
 * Builtin tools available to every brain regardless of connectors. The most
 * important is `fetch_url`, which lets the brain actually read the seed links
 * the owner provides (and any URLs it discovers via MCP tools).
 */

export const BUILTIN_TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        'Fetch the text content of an http(s) URL. Use this to read seed links, ' +
        'docs, or any URL surfaced by other tools. Returns truncated plain text.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The http(s) URL to fetch.' },
        },
        required: ['url'],
      },
    },
  },
];

const BUILTIN_NAMES = new Set(BUILTIN_TOOLS.map((t) => t.function.name));
export const isBuiltin = (name: string): boolean => BUILTIN_NAMES.has(name);

/** Very small HTML -> text reduction; good enough to feed a model. */
function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function runBuiltin(
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  if (name !== 'fetch_url') throw new Error(`Unknown builtin tool: ${name}`);

  const url = String(args.url || '');
  if (!/^https?:\/\//i.test(url)) {
    return 'Error: only http(s) URLs are supported.';
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'BrainAsAService/0.1 (+synthesis)' },
      redirect: 'follow',
    });
    clearTimeout(timeout);
    if (!res.ok) return `Error: HTTP ${res.status} fetching ${url}`;

    const contentType = res.headers.get('content-type') || '';
    const buf = await res.arrayBuffer();
    const limited = buf.slice(0, LIMITS.fetchUrlBytes);
    const text = new TextDecoder('utf-8', { fatal: false }).decode(limited);
    const out = /html/i.test(contentType) ? stripHtml(text) : text;
    return out || '(empty response)';
  } catch (err: any) {
    return `Error fetching ${url}: ${err?.message || String(err)}`;
  }
}

import { z } from 'zod';
import type { ToolDef } from '../llm/portkey.js';
import { SynthesizedBrainSchema, type SynthesizedBrain } from '../types.js';

/**
 * The terminal tool of the synthesis loop. When the model has finished
 * exploring the sources it calls `submit_synthesis` with the compiled,
 * evidence-cited brain. Forcing the model through a typed tool (rather than
 * free-form JSON in prose) is what makes the output reliable.
 */
const evidence = {
  type: 'array',
  description: 'Source references backing this item: URLs, PR numbers, page titles, tool result ids. Required — never assert without evidence.',
  items: { type: 'string' },
};

export const SUBMIT_SYNTHESIS_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'submit_synthesis',
    description:
      'Submit the finished brain. Call this exactly once, after exploring the ' +
      'connected sources. Every factual item must include evidence. Prefer ' +
      'omitting a claim over guessing.',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: 'A tight executive summary of who/what this brain is for and what they do.',
        },
        profile: {
          type: 'object',
          properties: {
            role: { type: 'string' },
            focusAreas: { type: 'array', items: { type: 'string' } },
            tenureSignal: { type: 'string', description: 'Any signal about tenure/seniority and its basis.' },
            narrative: { type: 'string', description: 'A few sentences characterizing the subject.' },
          },
          required: ['role', 'narrative'],
        },
        expertise: {
          type: 'array',
          description: 'Ranked areas of expertise with evidence.',
          items: {
            type: 'object',
            properties: {
              topic: { type: 'string' },
              level: { type: 'string', enum: ['core', 'strong', 'familiar'] },
              notes: { type: 'string' },
              evidence,
            },
            required: ['topic', 'level', 'evidence'],
          },
        },
        keyWork: {
          type: 'array',
          description: 'Notable artifacts: significant PRs, design docs, dashboards, runbooks.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              type: { type: 'string', description: 'e.g. pull_request, design_doc, dashboard, runbook' },
              url: { type: 'string' },
              summary: { type: 'string' },
              evidence,
            },
            required: ['title', 'evidence'],
          },
        },
        systems: {
          type: 'array',
          description: 'Services/systems/dashboards the subject owns or heavily contributes to.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              role: { type: 'string', description: 'owner | maintainer | contributor | on-call' },
              description: { type: 'string' },
              evidence,
            },
            required: ['name', 'evidence'],
          },
        },
        procedures: {
          type: 'array',
          description: 'Reusable "how X gets done" runbooks extracted from the sources.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              whenToUse: { type: 'string' },
              steps: { type: 'array', items: { type: 'string' } },
              evidence,
            },
            required: ['name', 'steps', 'evidence'],
          },
        },
        faq: {
          type: 'array',
          description: 'Questions a new teammate would ask, with canonical answers.',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              answer: { type: 'string' },
              evidence,
            },
            required: ['question', 'answer'],
          },
        },
        openQuestions: {
          type: 'array',
          description: 'Gaps the brain could not resolve from available sources.',
          items: { type: 'string' },
        },
        sourcesUsed: {
          type: 'array',
          items: {
            type: 'object',
            properties: { connector: { type: 'string' }, note: { type: 'string' } },
            required: ['connector'],
          },
        },
      },
      required: ['summary', 'profile', 'expertise'],
    },
  },
};

/**
 * Lenient parse: validate, dropping malformed array items rather than failing
 * the whole synthesis. The forced tool schema makes valid output the common
 * case; this just guarantees we never throw on a slightly-off payload.
 */
export function parseSynthesis(argsJson: string): SynthesizedBrain {
  let raw: any;
  try {
    raw = JSON.parse(argsJson);
  } catch {
    raw = {};
  }
  if (!raw || typeof raw !== 'object') raw = {};

  const fast = SynthesizedBrainSchema.safeParse(raw);
  if (fast.success) return fast.data;

  // Defensive path: keep good items, discard bad ones.
  const shape = SynthesizedBrainSchema.shape;
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const field = (shape as Record<string, z.ZodTypeAny>)[key];
    if (!field) continue;
    if (Array.isArray(value)) {
      const itemSchema = unwrapArrayItem(field);
      cleaned[key] = itemSchema
        ? value.filter((item) => itemSchema.safeParse(item).success)
        : value;
    } else {
      cleaned[key] = value;
    }
  }
  const second = SynthesizedBrainSchema.safeParse(cleaned);
  return second.success ? second.data : SynthesizedBrainSchema.parse({});
}

/** Pull the element schema out of `z.array(...).default(...)` style fields. */
function unwrapArrayItem(field: z.ZodTypeAny): z.ZodTypeAny | null {
  let cur: any = field;
  // Peel ZodDefault / ZodOptional wrappers.
  while (cur?._def?.innerType) cur = cur._def.innerType;
  if (cur?._def?.typeName === 'ZodArray') return cur._def.type as z.ZodTypeAny;
  return null;
}

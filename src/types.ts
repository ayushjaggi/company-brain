import { z } from 'zod';

/* ----------------------------------------------------------------------------
 * LLM configuration — Claude through Portkey, routed to Bedrock.
 *
 * A brain owner supplies their own Portkey API key. The virtual key (or config
 * id) is what Portkey uses to reach the underlying Bedrock account/region; the
 * model is the Bedrock model id. We never call Anthropic/Bedrock directly — the
 * Portkey gateway is the only seam.
 * ------------------------------------------------------------------------- */
export const LlmConfigSchema = z.object({
  portkeyApiKey: z.string().min(1, 'Portkey API key is required'),
  /** Portkey virtual key mapping to the user's Bedrock credentials/region. */
  virtualKey: z.string().optional(),
  /** Alternatively, a Portkey config id (takes precedence over virtualKey if both unusual). */
  config: z.string().optional(),
  /** Override the Portkey gateway base URL (self-hosted gateways). */
  baseURL: z.string().url().optional(),
  /** Bedrock model id, e.g. anthropic.claude-3-5-sonnet-20241022-v2:0 */
  model: z.string().min(1, 'Model id is required'),
  maxTokens: z.number().int().positive().optional(),
});
export type LlmConfig = z.infer<typeof LlmConfigSchema>;

/* ----------------------------------------------------------------------------
 * Connectors — every source is an MCP server we act as a client to.
 *
 * `description` (what it is) and `usageGuidance` (when/why to use it) are
 * injected into the model's system prompt so it knows which source to reach for.
 * This is the "tell the brain what this MCP server is for" requirement.
 * ------------------------------------------------------------------------- */
export const TransportSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stdio'),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string()).default({}),
  }),
  z.object({
    type: z.literal('http'), // streamable HTTP
    url: z.string().url(),
    headers: z.record(z.string()).default({}),
  }),
  z.object({
    type: z.literal('sse'),
    url: z.string().url(),
    headers: z.record(z.string()).default({}),
  }),
]);
export type Transport = z.infer<typeof TransportSchema>;

export const ConnectorKind = z.enum(['github', 'grafana', 'confluence', 'custom']);
export type ConnectorKind = z.infer<typeof ConnectorKind>;

export const ConnectorSchema = z.object({
  id: z.string(),
  kind: ConnectorKind,
  name: z.string().min(1),
  description: z.string().default(''),
  usageGuidance: z.string().default(''),
  transport: TransportSchema,
  enabled: z.boolean().default(true),
});
export type Connector = z.infer<typeof ConnectorSchema>;

/* ----------------------------------------------------------------------------
 * The brain (tenant).
 * ------------------------------------------------------------------------- */
export const BrainSubjectSchema = z.object({
  /** Free-text description of who/what this brain is for. */
  description: z.string().default(''),
  /** Known handles in external systems, e.g. { github: "octocat", slack: "U123" } */
  identities: z.record(z.string()).default({}),
  /** Seed links the brain should read (docs, dashboards, repos). */
  links: z.array(z.string()).default([]),
});
export type BrainSubject = z.infer<typeof BrainSubjectSchema>;

export const BrainTypeSchema = z.enum(['individual', 'team']);
export type BrainType = z.infer<typeof BrainTypeSchema>;

/** Input accepted when creating/updating a brain. */
export const BrainInputSchema = z.object({
  name: z.string().min(1),
  type: BrainTypeSchema,
  subject: BrainSubjectSchema.default({ description: '', identities: {}, links: [] }),
  llm: LlmConfigSchema.optional(),
  connectors: z.array(ConnectorSchema).default([]),
});
export type BrainInput = z.infer<typeof BrainInputSchema>;

/* ----------------------------------------------------------------------------
 * Synthesized brain artifact — the compiled, evidence-cited knowledge.
 * Parsed leniently from model output (drop malformed pieces rather than fail).
 * ------------------------------------------------------------------------- */
const Evidence = z.array(z.string()).default([]);

export const SynthesizedBrainSchema = z.object({
  summary: z.string().default(''),
  profile: z
    .object({
      role: z.string().default(''),
      focusAreas: z.array(z.string()).default([]),
      tenureSignal: z.string().default(''),
      narrative: z.string().default(''),
    })
    .default({ role: '', focusAreas: [], tenureSignal: '', narrative: '' }),
  expertise: z
    .array(
      z.object({
        topic: z.string(),
        level: z.enum(['core', 'strong', 'familiar']).default('familiar'),
        notes: z.string().default(''),
        evidence: Evidence,
      }),
    )
    .default([]),
  keyWork: z
    .array(
      z.object({
        title: z.string(),
        type: z.string().default(''),
        url: z.string().default(''),
        summary: z.string().default(''),
        evidence: Evidence,
      }),
    )
    .default([]),
  systems: z
    .array(
      z.object({
        name: z.string(),
        role: z.string().default(''),
        description: z.string().default(''),
        evidence: Evidence,
      }),
    )
    .default([]),
  procedures: z
    .array(
      z.object({
        name: z.string(),
        whenToUse: z.string().default(''),
        steps: z.array(z.string()).default([]),
        evidence: Evidence,
      }),
    )
    .default([]),
  faq: z
    .array(
      z.object({
        question: z.string(),
        answer: z.string(),
        evidence: Evidence,
      }),
    )
    .default([]),
  openQuestions: z.array(z.string()).default([]),
  sourcesUsed: z
    .array(z.object({ connector: z.string(), note: z.string().default('') }))
    .default([]),
});
export type SynthesizedBrain = z.infer<typeof SynthesizedBrainSchema>;

/* ----------------------------------------------------------------------------
 * The persisted brain record.
 * ------------------------------------------------------------------------- */
export interface Brain {
  id: string;
  name: string;
  type: BrainType;
  subject: BrainSubject;
  llm?: LlmConfig;
  connectors: Connector[];
  brainDoc?: SynthesizedBrain;
  lastSynthesizedAt?: string;
  lastSynthesisStats?: { rounds: number; toolCalls: number; connectorsConnected: string[] };
  createdAt: string;
  updatedAt: string;
}

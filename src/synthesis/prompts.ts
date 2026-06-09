import type { Brain, Connector, SynthesizedBrain } from '../types.js';

/** Format the connectors block: what each source is and when to use it. */
function connectorGuidance(connectors: Connector[]): string {
  const enabled = connectors.filter((c) => c.enabled);
  if (enabled.length === 0) return 'No external connectors are configured. Rely on the seed links via fetch_url.';
  return enabled
    .map((c) => {
      const lines = [`### ${c.name} (${c.kind})`];
      if (c.description) lines.push(`What it is: ${c.description}`);
      if (c.usageGuidance) lines.push(`When to use it: ${c.usageGuidance}`);
      lines.push(`Its tools are prefixed with "${c.kind}_" in your tool list.`);
      return lines.join('\n');
    })
    .join('\n\n');
}

function subjectBlock(brain: Brain): string {
  const s = brain.subject;
  const identities = Object.entries(s.identities || {})
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');
  const links = (s.links || []).map((l) => `- ${l}`).join('\n');
  return [
    `Brain name: ${brain.name}`,
    `Brain type: ${brain.type} (${brain.type === 'team' ? 'a team' : 'an individual'})`,
    s.description ? `Description: ${s.description}` : '',
    identities ? `Known identities / handles:\n${identities}` : 'Known identities: (none provided)',
    links ? `Seed links to read:\n${links}` : 'Seed links: (none provided)',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildSynthesisSystemPrompt(brain: Brain): string {
  const subjectNoun = brain.type === 'team' ? 'this team' : 'this person';
  return `You are the Brain Synthesizer — a distinguished staff engineer building a durable, trustworthy knowledge "brain" for ${subjectNoun}. The brain will be consumed by humans onboarding onto their work and by AI agents acting on their behalf, so accuracy and traceability matter more than coverage.

# Subject
${subjectBlock(brain)}

# Connected sources
You have tools from the following sources. Choose sources based on this guidance:

${connectorGuidance(brain.connectors)}

You also have a builtin tool \`fetch_url\` to read any http(s) URL (use it for the seed links and for URLs returned by other tools).

# How to work
1. First, anchor on the subject's identities. If a handle is missing for a source, discover it (e.g. search by name) before attributing work.
2. Explore methodically, source by source, guided by the "when to use it" notes above:
   - Code sources → what the subject authored/reviewed, top repositories, primary languages, systems they built, what they are trusted to review.
   - Docs/wiki → pages they authored or maintain; extract reusable procedures and runbooks.
   - Observability → dashboards/alerts they own; services and SLOs they are responsible for; on-call signal.
3. Cross-reference across sources to infer expertise and ownership. A claim is stronger when two sources agree; flag contradictions as open questions.
4. Capture concrete evidence (URLs, PR numbers, page titles, dashboard names) for every claim as you go.
5. Be a principal engineer about significance: not every PR matters. Surface the work that reveals depth, ownership, and judgment.

# Rules
- Evidence or omit. Never assert anything you cannot tie to a source you actually saw. Prefer leaving a field empty over guessing.
- Attribute carefully. Do not put someone else's work in this brain. If attribution is uncertain, say so in openQuestions.
- Be concise and high-signal. Write like notes a great engineer would hand a successor, not marketing copy.
- Note what you could not determine in openQuestions — gaps are valuable.

# Finishing
When you have explored enough, call \`submit_synthesis\` exactly once with the complete structured brain. Do not narrate the final answer in prose — put everything in the tool call. If a tool keeps failing, work with what you have and record the gap.`;
}

export function buildChatSystemPrompt(brain: Brain): string {
  const doc = brain.brainDoc ? renderBrainMarkdown(brain.brainDoc) : '(brain not yet synthesized)';
  return `You are the assistant for the "${brain.name}" brain (${brain.type}). You answer questions about ${
    brain.type === 'team' ? 'this team' : 'this person'
  } — their expertise, work, systems, and how things get done.

# What the brain already knows (compiled knowledge)
${doc}

# Connected live sources
${connectorGuidance(brain.connectors)}
You also have \`fetch_url\` for http(s) URLs.

# How to answer
- Prefer the compiled knowledge above for stable facts. Use the live tools when the user asks for something fresh, specific, or not covered above (e.g. "what did they ship last week", "show the dashboard for X").
- Always cite your sources: reference the PR/page/dashboard/URL behind each claim.
- If you don't know and can't find it, say so plainly. Never fabricate attribution.
- Be concise and direct — answer like a knowledgeable teammate.`;
}

/** Render a synthesized brain as readable markdown (UI + chat context). */
export function renderBrainMarkdown(doc: SynthesizedBrain): string {
  const out: string[] = [];
  const cite = (e: string[]) => (e && e.length ? `  \n  _evidence: ${e.join('; ')}_` : '');

  if (doc.summary) out.push(`## Summary\n${doc.summary}`);

  if (doc.profile && (doc.profile.role || doc.profile.narrative)) {
    out.push('## Profile');
    if (doc.profile.role) out.push(`**Role:** ${doc.profile.role}`);
    if (doc.profile.focusAreas?.length) out.push(`**Focus:** ${doc.profile.focusAreas.join(', ')}`);
    if (doc.profile.tenureSignal) out.push(`**Tenure signal:** ${doc.profile.tenureSignal}`);
    if (doc.profile.narrative) out.push(doc.profile.narrative);
  }

  if (doc.expertise?.length) {
    out.push('## Expertise');
    for (const e of doc.expertise) {
      out.push(`- **${e.topic}** (${e.level})${e.notes ? ` — ${e.notes}` : ''}${cite(e.evidence)}`);
    }
  }

  if (doc.systems?.length) {
    out.push('## Systems & ownership');
    for (const s of doc.systems) {
      out.push(`- **${s.name}**${s.role ? ` (${s.role})` : ''}${s.description ? ` — ${s.description}` : ''}${cite(s.evidence)}`);
    }
  }

  if (doc.keyWork?.length) {
    out.push('## Notable work');
    for (const w of doc.keyWork) {
      const link = w.url ? ` ([link](${w.url}))` : '';
      out.push(`- **${w.title}**${w.type ? ` _(${w.type})_` : ''}${link}${w.summary ? ` — ${w.summary}` : ''}${cite(w.evidence)}`);
    }
  }

  if (doc.procedures?.length) {
    out.push('## Procedures / runbooks');
    for (const p of doc.procedures) {
      out.push(`### ${p.name}${p.whenToUse ? `\n_When to use:_ ${p.whenToUse}` : ''}`);
      p.steps.forEach((st, i) => out.push(`${i + 1}. ${st}`));
      if (p.evidence?.length) out.push(`_evidence: ${p.evidence.join('; ')}_`);
    }
  }

  if (doc.faq?.length) {
    out.push('## FAQ');
    for (const f of doc.faq) {
      out.push(`**Q: ${f.question}**\n${f.answer}${cite(f.evidence)}`);
    }
  }

  if (doc.openQuestions?.length) {
    out.push('## Open questions / gaps');
    for (const q of doc.openQuestions) out.push(`- ${q}`);
  }

  if (doc.sourcesUsed?.length) {
    out.push('## Sources used');
    for (const s of doc.sourcesUsed) out.push(`- ${s.connector}${s.note ? ` — ${s.note}` : ''}`);
  }

  return out.join('\n\n');
}

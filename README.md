# Brain-as-a-Service

Synthesize a living **knowledge brain** for an individual or a team from the systems they actually use.

You define a brain (a tenant), point it at Claude via your **Portkey → Bedrock** credentials, connect **MCP sources** (GitHub, Grafana, Confluence, or *any* custom MCP server — each with a note on *what it is* and *when to use it*), and the brain agentically explores those sources to compile an evidence-cited profile: expertise, systems owned, notable work, runbooks, and an FAQ. It's browsable, chattable, and itself exposed **as an MCP server** so any agent can consume it.

A working v1 of the **company-brain** idea: the knowledge layer between a company's scattered, tacit know-how and reliable AI automation — built one person or team at a time.

---

## How it works

```
   You ──define──▶ Brain (individual | team)
                     │
        connectors (MCP clients)        LLM (one gateway)
   GitHub · Grafana · Confluence ──▶  Claude  ──▶  Portkey  ──▶  Bedrock
        · any custom MCP server          ▲
                     │                    │ agentic loop:
                     ▼                    │  explore tools → cite evidence
            Synthesized Brain  ◀──────────┘  → submit_synthesis
              (profile, expertise, systems,
               notable work, runbooks, FAQ)
                     │
        ┌────────────┼─────────────┐
     Hub UI        Chat        Brain MCP server
   (browse)    (ask, w/ live    (agents consume it:
                source lookups)   brain_ask / brain_search)
```

- **One LLM seam.** Every model call goes through `src/llm/portkey.ts`. Claude is reached via the Portkey gateway (OpenAI-compatible wire format) routed to Amazon Bedrock with *your* Portkey virtual key. Swapping providers later is config, not a rewrite.
- **Connectors are MCP servers.** We're the client (`src/mcp/manager.ts`). Each connector carries a `description` and `usageGuidance` that go straight into the model's system prompt, so it knows which source to reach for.
- **No vector DB in v1.** The brain is the synthesized artifacts plus live agentic access to the sources. Simpler, current best practice; embeddings can come later.

---

## Prerequisites

- **Node.js ≥ 18.17**
- A **Portkey** account with an API key and a **virtual key** that routes to your **Bedrock** (with Claude model access). Note your Bedrock model id, e.g. `anthropic.claude-3-5-sonnet-20241022-v2:0`.
- Credentials for whichever sources you connect.
- External MCP servers must be reachable:
  - **GitHub** — official *remote* server `https://api.githubcopilot.com/mcp/`; just paste a token. No install.
  - **Grafana** — `mcp-grafana` binary on PATH (or a running HTTP instance to point at).
  - **Confluence** — `mcp-atlassian` via `uvx` (install [`uv`](https://docs.astral.sh/uv/)) or Docker.
  - **Custom** — any stdio command, streamable-HTTP URL, or SSE URL.

## Run

```bash
npm install
cp .env.example .env   # optional: set PORT and UI prefill defaults
npm run dev            # or: npm start
# open http://localhost:8787
```

## Use

1. **New brain** → name it, pick *individual* or *team*.
2. **Configure**:
   - *Subject*: a description, identities (`github=octocat`, one per line), and seed links.
   - *Claude via Portkey*: paste your Portkey API key, virtual key, and model id.
   - *Connectors*: pick a preset (GitHub/Grafana/Confluence) or **Custom**, fill in the secrets in the transport fields, and — importantly — write **what it is** and **when to use it**.
3. **Save**, then open the **Brain** tab and click **Synthesize brain**. Watch the agent explore the sources live; the compiled, cited brain renders when it finishes.
4. **Chat** with the brain — it answers from the compiled knowledge and reaches into the live sources for anything fresh.

## Serve a brain to agents (MCP)

Any synthesized brain can be mounted as an MCP server over stdio:

```bash
npm run brain-mcp -- <brainId>     # brainId is in the URL / data/brains.json
```

Tools exposed: `brain_get_profile`, `brain_search`, `brain_ask`. Point Claude Desktop/Code (or any MCP client) at this command to let an agent consume the brain.

---

## Layout

```
src/
  config.ts              limits, paths, UI defaults
  types.ts               domain types + zod schemas (brain, connector, synthesized brain)
  store/jsonStore.ts     file-backed brain repository (swap for Postgres later)
  llm/portkey.ts         the only LLM seam — Claude via Portkey → Bedrock
  mcp/
    connectors.ts        presets for github/grafana/confluence/custom
    builtins.ts          builtin fetch_url tool
    manager.ts           MCP client: connect, list tools, route tool calls
  synthesis/
    schema.ts            submit_synthesis tool schema + lenient parser
    prompts.ts           system prompts + brain→markdown renderer
    agent.ts             shared agentic loop
    engine.ts            full synthesis run (connect → explore → compile)
  chat/chat.ts           chat-with-brain loop (artifacts + live tools)
  api/server.ts          Fastify API + SSE synthesis stream + static UI
  brainMcpServer.ts      expose a brain AS an MCP server
public/                  single-page hub UI (no build step)
```

## Notes / limitations (v1)

- Single-user, local tool. Brain config (including secrets) is stored in `data/brains.json`; the API redacts the Portkey key in responses, but treat the data dir as sensitive. Production would encrypt secrets and add real auth/tenancy.
- Agentic loops are bounded (`src/config.ts` `LIMITS`) to keep token usage and latency in check; tool results are truncated.
- Synthesis quality depends on the sources you connect and the identities you provide. Garbage in, thin brain out.

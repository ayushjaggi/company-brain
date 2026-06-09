import type { ConnectorKind, Transport } from '../types.js';

/**
 * Presets describe the well-known MCP servers we support out of the box. They
 * pre-fill the UI with a sensible transport plus the two fields the model relies
 * on: `description` (what the source is) and `usageGuidance` (when to reach for
 * it). Users edit the placeholder secrets; the "custom" kind lets them point at
 * any MCP server at all.
 *
 * Note: Grafana and Confluence MCP servers are external processes the operator
 * must have available (installed binary, `uvx`, or a reachable URL). GitHub's
 * official remote server needs no install — just a token.
 */
export interface ConnectorPreset {
  kind: ConnectorKind;
  label: string;
  description: string;
  usageGuidance: string;
  transport: Transport;
  /** Human notes shown in the UI about prerequisites. */
  setupNote: string;
}

export const CONNECTOR_PRESETS: Record<ConnectorKind, ConnectorPreset> = {
  github: {
    kind: 'github',
    label: 'GitHub',
    description:
      'GitHub — source code, pull requests, issues, code reviews, and commit history.',
    usageGuidance:
      'Use to discover what code, PRs, and issues the subject authored or reviewed; ' +
      'infer the systems they built and own, their primary languages, and their areas ' +
      'of technical depth. Cross-reference review activity to find what they are trusted on.',
    transport: {
      type: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer <PASTE_GITHUB_TOKEN>' },
    },
    setupNote:
      "GitHub's official remote MCP server. Create a fine-grained PAT with repo read " +
      'access and paste it into the Authorization header. No local install required.',
  },
  grafana: {
    kind: 'grafana',
    label: 'Grafana',
    description:
      'Grafana — dashboards, panels, alert rules, datasources, and observability metadata.',
    usageGuidance:
      'Use to find which dashboards and alerts the subject or team owns or edits, what ' +
      'services and SLOs they monitor, and their operational/on-call responsibilities. ' +
      'Read dashboard titles and descriptions for ownership signal; do not pull raw time-series.',
    transport: {
      type: 'stdio',
      command: 'mcp-grafana',
      args: [],
      env: {
        GRAFANA_URL: '<https://your-org.grafana.net>',
        GRAFANA_API_KEY: '<PASTE_GRAFANA_SERVICE_ACCOUNT_TOKEN>',
      },
    },
    setupNote:
      "Requires Grafana Labs' `mcp-grafana` binary on PATH (or point a custom HTTP " +
      'transport at a running instance). Use a service-account token with viewer scope.',
  },
  confluence: {
    kind: 'confluence',
    label: 'Confluence',
    description:
      'Confluence — wiki pages, design docs, runbooks, meeting notes, and team documentation.',
    usageGuidance:
      'Use to find documentation the subject authored or maintains, extract reusable ' +
      'procedures and runbooks, and understand documented team knowledge and decisions. ' +
      'Reconcile what docs claim against what other sources (code, incidents) actually show.',
    transport: {
      type: 'stdio',
      command: 'uvx',
      args: ['mcp-atlassian'],
      env: {
        CONFLUENCE_URL: '<https://your-org.atlassian.net/wiki>',
        CONFLUENCE_USERNAME: '<you@org.com>',
        CONFLUENCE_API_TOKEN: '<PASTE_ATLASSIAN_API_TOKEN>',
      },
    },
    setupNote:
      'Uses the `mcp-atlassian` server via `uvx` (install `uv` first) or Docker. ' +
      'Generate an Atlassian API token for the service account.',
  },
  custom: {
    kind: 'custom',
    label: 'Custom MCP server',
    description: 'Describe what this source is (e.g. "Internal incident DB MCP server").',
    usageGuidance:
      'Describe when the brain should use this source and for which use cases ' +
      '(e.g. "Use to look up past incidents the subject was paged for and their resolutions").',
    transport: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'your-mcp-server-package'],
      env: {},
    },
    setupNote:
      'Point at any MCP server: a stdio command, a streamable-HTTP URL, or an SSE URL. ' +
      'Fill in a clear description and usage guidance so the brain knows when to use it.',
  },
};

export const PRESET_LIST = Object.values(CONNECTOR_PRESETS);

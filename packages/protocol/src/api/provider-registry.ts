/** Static provider registry: labels, terms and the models Emberline ships knowing about. */
import type { AgentId, ModelCapabilityTier } from './runs.js';

/** 1-5 star rank for the multi-provider model matrix. */
export type ModelRank = 1 | 2 | 3 | 4 | 5;
export type ModelCapabilityTag = 'reasoning' | 'code' | 'ui_ux' | 'fast';

export interface ProviderModelInfo {
  /** What Emberline stores and compares; the CLI may be handed `cliId` instead. */
  id: string;
  /** The id the CLI is started with, when it differs from `id` (a built-in family alias). */
  cliId?: string;
  label: string;
  shortLabel: string;
  rank: ModelRank;
  tier: ModelCapabilityTier;
  badge: string;
  capabilities: ModelCapabilityTag[];
  description: string;
  /** Where the entry came from: shipped with Emberline, read from the CLI, a picker, typed in, or on a server of yours. */
  source: 'builtin' | 'cli' | 'picker' | 'manual' | 'local';
  /** ISO time the entry was last absent from a discovery; null or unset while it is present. */
  missingSince?: string | null;
  /** Shipped once, and its provider has withdrawn it: a saved choice of it stays, and nothing offers it. */
  retired?: true;
}

export type ProviderTermsRisk = 'low' | 'medium' | 'high';

/** What the vendor's terms say about running its CLI inside a platform like Emberline. */
export interface ProviderTerms {
  url: string;
  /** YYYY-MM-DD the note was last checked against the vendor's page. */
  checked: string;
  risk: ProviderTermsRisk;
  summary: string;
}

export interface ProviderRegistryEntry {
  id: AgentId;
  label: string;
  shortLabel: string;
  badge: string;
  authKind: 'host_or_key' | 'api_key' | 'cli_auth' | 'none';
  keyConfigField?: 'anthropicKeyConfigured' | 'openaiKeyConfigured';
  description: string;
  terms: ProviderTerms;
  models: ProviderModelInfo[];
}

type ModelDef = Omit<ProviderModelInfo, 'source'>;

const REGISTRY_DEFS: Record<AgentId, Omit<ProviderRegistryEntry, 'models'> & { models: ModelDef[] }> = {
  claude: {
    id: 'claude',
    label: 'Claude Code (Anthropic)',
    shortLabel: 'Claude',
    badge: 'Primary Host CLI / API',
    authKind: 'host_or_key',
    keyConfigField: 'anthropicKeyConfigured',
    description:
      'Official Anthropic Claude Code CLI with deep worktree tool execution and host OAuth / API key support.',
    terms: {
      url: 'https://code.claude.com/docs/en/legal-and-compliance',
      checked: '2026-10-16',
      risk: 'low',
      summary: 'Unmodified Claude Code with your own subscription is allowed, also when a platform hosts it.',
    },
    models: [
      {
        id: 'fable',
        label: 'Claude Fable',
        shortLabel: 'fable',
        rank: 5,
        tier: 'high',
        badge: '★5 · HIGH · FRONTIER',
        capabilities: ['reasoning', 'code'],
        description: 'Frontier architectural synthesis, multi-step system planning & deep reasoning.',
      },
      {
        id: 'opus',
        label: 'Claude Opus',
        shortLabel: 'opus',
        rank: 4,
        tier: 'high',
        badge: '★4 · HIGH · FLAGSHIP',
        capabilities: ['reasoning', 'code', 'ui_ux'],
        description: 'Flagship full-stack engineering, complex backend logic, security & DB design.',
      },
      {
        id: 'sonnet',
        label: 'Claude Sonnet',
        shortLabel: 'sonnet',
        rank: 3,
        tier: 'medium',
        badge: '★3 · MEDIUM · BALANCED',
        capabilities: ['code', 'ui_ux', 'fast'],
        description: 'Balanced high-speed coding, test automation, UI components & daily feature work.',
      },
      {
        id: 'haiku',
        label: 'Claude Haiku',
        shortLabel: 'haiku',
        rank: 2,
        tier: 'low',
        badge: '★2 · LOW · FAST',
        capabilities: ['fast', 'code'],
        description: 'Ultra-fast, token-efficient model for quick fixes, linting & lightweight tasks.',
      },
    ],
  },
  antigravity: {
    id: 'antigravity',
    label: 'Antigravity (AGY CLI)',
    shortLabel: 'AGY',
    badge: 'Agentic UI/UX & Full-Stack',
    authKind: 'cli_auth',
    description:
      'Google DeepMind Antigravity CLI specialized in visual UI/UX craftsmanship and full-stack flows.',
    terms: {
      url: 'https://antigravity.google/docs/faq/',
      checked: '2026-10-16',
      risk: 'high',
      summary: 'Consumer logins inside third-party tools are not supported; Google has suspended accounts.',
    },
    models: [
      {
        id: 'argon',
        label: 'Antigravity Argon Pro',
        shortLabel: 'argon',
        rank: 5,
        tier: 'high',
        badge: '★5 · HIGH · FRONTIER',
        capabilities: ['ui_ux', 'reasoning', 'code'],
        description: 'Frontier creative UI/UX design systems, interactive layouts & full-stack architecture.',
      },
      {
        id: 'gemini-pro',
        label: 'Antigravity Gemini Pro',
        shortLabel: 'gemini-pro',
        rank: 4,
        tier: 'high',
        badge: '★4 · HIGH · DEEP CONTEXT',
        capabilities: ['reasoning', 'code', 'ui_ux'],
        description: 'Large-context multi-file reasoning and complex web/mobile engineering.',
      },
      {
        id: 'gemini-flash',
        label: 'Antigravity Flash',
        shortLabel: 'gemini-flash',
        rank: 3,
        tier: 'medium',
        badge: '★3 · MEDIUM · BALANCED',
        capabilities: ['fast', 'ui_ux', 'code'],
        description: 'High-speed UI iteration, styling polish & component verification.',
      },
      {
        id: 'gemini-flash-lite',
        label: 'Antigravity Flash-Lite',
        shortLabel: 'flash-lite',
        rank: 1,
        tier: 'low',
        badge: '★1 · LOW · LIGHT',
        capabilities: ['fast'],
        description: 'Lightweight rapid tasks and quick syntax checks.',
      },
    ],
  },
  codex: {
    id: 'codex',
    label: 'OpenAI Codex CLI',
    shortLabel: 'Codex',
    badge: 'OpenAI API / CLI',
    authKind: 'api_key',
    keyConfigField: 'openaiKeyConfigured',
    description: 'OpenAI Codex terminal agent, on your ChatGPT plan or an API key.',
    terms: {
      url: 'https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan',
      checked: '2026-10-16',
      risk: 'low',
      summary: 'Codex CLI is included in ChatGPT plans.',
    },
    // Family names, as Antigravity's: each stands for the newest model of it that the CLI lists.
    models: [
      {
        id: 'astra',
        label: 'OpenAI Astra',
        shortLabel: 'astra',
        rank: 5,
        tier: 'high',
        badge: '★5 · HIGH · FRONTIER',
        capabilities: ['reasoning', 'code'],
        description: 'Frontier analytical reasoning, complex algorithms & system architecture.',
      },
      {
        id: 'sol',
        label: 'OpenAI Sol',
        shortLabel: 'sol',
        rank: 4,
        tier: 'high',
        badge: '★4 · HIGH · FLAGSHIP',
        capabilities: ['code', 'ui_ux', 'reasoning'],
        description: 'Flagship general-purpose full-stack engineering and API design.',
      },
      {
        id: 'terra',
        label: 'OpenAI Terra',
        shortLabel: 'terra',
        rank: 3,
        tier: 'medium',
        badge: '★3 · MEDIUM · BALANCED',
        capabilities: ['code', 'fast', 'reasoning'],
        description: 'Fast reasoning model optimized for code generation and automated testing.',
      },
      {
        id: 'luna',
        label: 'OpenAI Luna',
        shortLabel: 'luna',
        rank: 2,
        tier: 'low',
        badge: '★2 · LOW · FAST',
        capabilities: ['fast', 'code'],
        description: 'Compact, low-cost model for quick edits and boilerplate tasks.',
      },
    ],
  },
  copilot: {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    shortLabel: 'Copilot',
    badge: 'GitHub CLI Auth',
    authKind: 'cli_auth',
    description: 'GitHub Copilot agentic CLI using your GitHub subscription models.',
    terms: {
      url: 'https://docs.github.com/en/copilot',
      checked: '2026-10-16',
      risk: 'medium',
      summary: 'No explicit policy for hosted use found; check your plan.',
    },
    models: [
      {
        id: 'opus',
        label: 'Copilot · Claude Opus',
        shortLabel: 'opus',
        rank: 4,
        tier: 'high',
        badge: '★4 · HIGH · FLAGSHIP',
        capabilities: ['reasoning', 'code'],
        description: 'High-capability architectural and backend engineering via Copilot.',
      },
      {
        id: 'sol',
        label: 'Copilot · OpenAI Sol',
        shortLabel: 'sol',
        rank: 4,
        tier: 'high',
        badge: '★4 · HIGH · FLAGSHIP',
        capabilities: ['code', 'ui_ux'],
        description: 'Full-stack implementation and UI workflows via Copilot.',
      },
      {
        id: 'sonnet',
        label: 'Copilot · Claude Sonnet',
        shortLabel: 'sonnet',
        rank: 3,
        tier: 'medium',
        badge: '★3 · MEDIUM · BALANCED',
        capabilities: ['code', 'fast'],
        description: 'Balanced speed and accuracy for daily coding & QA.',
      },
      {
        id: 'luna',
        label: 'Copilot · OpenAI Luna',
        shortLabel: 'luna',
        rank: 2,
        tier: 'low',
        badge: '★2 · LOW · FAST',
        capabilities: ['fast'],
        description: 'Fast lightweight completions and shell assistance.',
      },
    ],
  },
  aider: {
    id: 'aider',
    label: 'Aider Polyglot CLI',
    shortLabel: 'Aider',
    badge: 'Git-Aware Diff Agent',
    authKind: 'host_or_key',
    description: 'Aider AI pair-programming CLI with repository map and automatic git commits.',
    terms: {
      url: 'https://aider.chat/docs/',
      checked: '2026-10-16',
      risk: 'low',
      summary: 'Uses your own API keys.',
    },
    models: [
      {
        id: 'opus',
        label: 'Aider · Claude Opus',
        shortLabel: 'opus',
        rank: 5,
        tier: 'high',
        badge: '★5 · HIGH · ARCHITECT',
        capabilities: ['reasoning', 'code'],
        description: 'Deep multi-file refactoring with Architect + Editor mode.',
      },
      {
        // Aider has no list to read and no short name for it. OpenAI names it as o3's successor.
        id: 'gpt-6.2-sol',
        label: 'Aider · GPT-6.2 Sol',
        shortLabel: 'gpt-6.2-sol',
        rank: 5,
        tier: 'high',
        badge: '★5 · HIGH · REASONING',
        capabilities: ['reasoning', 'code'],
        description: 'Analytical multi-file code synthesis with OpenAI reasoning.',
      },
      {
        id: 'sonnet',
        label: 'Aider · Claude Sonnet',
        shortLabel: 'sonnet',
        rank: 3,
        tier: 'medium',
        badge: '★3 · MEDIUM · BALANCED',
        capabilities: ['code', 'fast'],
        description: 'Fast diff-based editing and test fixing.',
      },
      {
        id: 'haiku',
        label: 'Aider · Claude Haiku',
        shortLabel: 'haiku',
        rank: 2,
        tier: 'low',
        badge: '★2 · LOW · FAST',
        capabilities: ['fast'],
        description: 'Lightweight patches and quick edits.',
      },
    ],
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    shortLabel: 'OpenCode',
    badge: 'Local models',
    authKind: 'none',
    description: 'The open-source agent CLI. Emberline runs it on the models of your own servers.',
    terms: {
      url: 'https://github.com/anomalyco/opencode/blob/dev/LICENSE',
      checked: '2026-12-22',
      risk: 'low',
      summary: 'MIT licensed, and it needs no account.',
    },
    models: [],
  },
};

const retired = (
  id: string,
  label: string,
  rank: ModelRank,
  tier: ModelCapabilityTier,
): ProviderModelInfo => ({
  id,
  label,
  shortLabel: id,
  rank,
  tier,
  badge: '',
  capabilities: [],
  description: '',
  source: 'builtin',
  retired: true,
});
const O3 = retired('o3', 'OpenAI o3', 5, 'high');
const GPT_4O = retired('gpt-4o', 'GPT-4o', 4, 'high');
const O4_MINI = retired('o4-mini', 'OpenAI o4-mini', 3, 'medium');
const GPT_4O_MINI = retired('gpt-4o-mini', 'GPT-4o Mini', 2, 'low');

/** Models Emberline shipped with until 0.17.0; OpenAI shuts the last of them down on 14 January 2027. */
const RETIRED_MODELS: Partial<Record<AgentId, readonly ProviderModelInfo[]>> = {
  codex: [O3, GPT_4O, O4_MINI, GPT_4O_MINI],
  copilot: [GPT_4O, GPT_4O_MINI],
  aider: [O3],
};

/** The registry with every shipped model marked as built in. */
export const PROVIDER_REGISTRY = Object.fromEntries(
  Object.entries(REGISTRY_DEFS).map(([id, def]) => [
    id,
    {
      ...def,
      models: [
        ...def.models.map((m): ProviderModelInfo => ({ ...m, source: 'builtin' })),
        ...(RETIRED_MODELS[id as AgentId] ?? []),
      ],
    },
  ]),
) as Record<AgentId, ProviderRegistryEntry>;

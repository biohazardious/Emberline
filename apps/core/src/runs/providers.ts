import { claudeAdapter, secondaryCliAdapter } from '@emberline/adapter-claude';
import { codexAdapter } from '@emberline/adapter-codex';
import { openCodeAdapter } from '@emberline/adapter-opencode';
import { onLocalEndpoint, type ProviderAdapter } from '@emberline/adapter-sdk';
import { AgentId, isLocalModel } from '@emberline/protocol';

export type { ProviderAdapter, ProviderLaunchContext } from '@emberline/adapter-sdk';

/**
 * Every agent CLI's adapter, keyed by its `AgentId`: adding an id to the protocol enum fails the
 * build until it has an adapter here. Core reaches a CLI's launch, wording and limits only through these.
 */
const PROVIDERS: Readonly<Record<AgentId, ProviderAdapter>> = {
  claude: claudeAdapter,
  antigravity: secondaryCliAdapter('antigravity', 'Antigravity'),
  copilot: secondaryCliAdapter('copilot', 'Copilot'),
  codex: codexAdapter,
  aider: secondaryCliAdapter('aider', 'Aider'),
  opencode: openCodeAdapter,
};

/** The adapter for a run's `agent`; unknown ids (e.g. a stale prompt route tag) run Claude. */
export function providerAdapter(agent: string): ProviderAdapter {
  const id = AgentId.safeParse(agent);
  return id.success ? PROVIDERS[id.data] : PROVIDERS.claude;
}

/** The adapter of a run: on a model server of the user's own, a CLI's words about usage limits mean nothing. */
export function runAdapter(agent: string, model: string | null | undefined): ProviderAdapter {
  const adapter = providerAdapter(agent);
  return isLocalModel(model) ? onLocalEndpoint(adapter) : adapter;
}

export function providerIds(): AgentId[] {
  return [...AgentId.options];
}

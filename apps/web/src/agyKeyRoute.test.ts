import {
  activePersonas,
  type AgentId,
  buildPersonaSetup,
  type Credential,
  PERSONA_SETUPS,
  type PersonaRouteMap,
  readyAgents,
} from '@emberline/protocol';
import { describe, expect, it } from 'vitest';

describe("Antigravity's paid key", () => {
  const signedIn = { authenticated: true, method: 'oauth_cli', label: 'Google Account OAuth' } as const;
  // The Gemini key is saved: Aider uses the same one.
  const settings = {
    enabledProviders: ['claude', 'antigravity'],
    defaultAgent: 'claude',
    providerAuth: { claude: signedIn, antigravity: signedIn },
    antigravityTermsAcknowledged: true,
    anthropicKeyStored: true,
    openaiKeyStored: true,
    geminiKeyStored: true,
  } as unknown as Parameters<typeof readyAgents>[0];
  const agents = readyAgents(settings, () => true);
  const everyone = (agent: AgentId, credential: Credential): PersonaRouteMap =>
    Object.fromEntries(activePersonas().map((p) => [p.id, [{ agent, model: 'auto', credential }]]));
  const agyWays = (setup: (typeof PERSONA_SETUPS)[number], routes: PersonaRouteMap) =>
    new Set(
      Object.values(buildPersonaSetup(setup, { personas: activePersonas(), routes, agents }))
        .flat()
        .filter((r) => r.agent === 'antigravity')
        .map((r) => r.credential),
    );

  it('is not how Antigravity signs in for an AI suggestion', () => {
    expect(agents).toContainEqual({ agent: 'antigravity', credential: 'login' });
  });

  it.each(PERSONA_SETUPS)('is never picked by the preset %s', (setup) => {
    expect([...agyWays(setup, everyone('claude', 'api_key'))].filter((c) => c !== 'login')).toEqual([]);
    expect([...agyWays(setup, everyone('antigravity', 'login'))].filter((c) => c !== 'login')).toEqual([]);
  });

  it('stays where a person chose it', () => {
    expect(agyWays('balanced', everyone('antigravity', 'api_key'))).toContain('api_key');
  });
});

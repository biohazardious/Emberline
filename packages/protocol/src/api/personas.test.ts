import { afterEach, describe, expect, it } from 'vitest';
import { getModelInfoForProvider, setModelCatalog } from './model-catalog.js';
import {
  buildPersonaSetup,
  type ReadyAgent,
  readyAgents,
  setupAvailable,
  withFallbacks,
} from './persona-setups.js';
import {
  activePersonas,
  AgentPersona,
  allPersonas,
  type Persona,
  personaBase,
  personaStrength,
  resolvePersona,
  setPersonas,
} from './personas.js';
import type { PersonaRouteMap, Route } from './routing.js';

afterEach(() => {
  setPersonas(null);
  setModelCatalog(null);
});

const persona = (id: string, more: Partial<Persona> = {}): Persona => ({
  id,
  builtIn: false,
  basedOn: 'qa',
  label: id,
  shortLabel: 'X',
  hint: '',
  instructions: 'Do it.',
  strength: 2,
  edited: false,
  removed: false,
  replacedBy: null,
  ...more,
});

describe('the persona list', () => {
  it('starts with the seven predefined personas and takes added ones', () => {
    expect(activePersonas()).toHaveLength(7);
    expect(AgentPersona.safeParse('docs').success).toBe(false);
    setPersonas([...allPersonas(), persona('docs')]);
    expect(AgentPersona.parse('docs')).toBe('docs');
    expect([personaBase('docs'), personaStrength('docs')]).toEqual(['qa', 2]);
    expect([personaBase('nobody'), personaStrength('nobody')]).toEqual(['coder', 4]);
  });

  it('gives the work of a deleted persona to its stand-in, over several deletions, and never in a circle', () => {
    setPersonas([
      ...allPersonas(),
      persona('a', { removed: true, replacedBy: 'b' }),
      persona('b', { removed: true, replacedBy: 'qa' }),
      persona('c', { removed: true, replacedBy: 'd' }),
      persona('d', { removed: true, replacedBy: 'c' }),
    ]);
    expect(['a', 'b', 'c', 'nobody', 'dba'].map(resolvePersona)).toEqual([
      'qa',
      'qa',
      'coder',
      'coder',
      'dba',
    ]);
    // Its finished tasks still name it.
    expect(AgentPersona.safeParse('a').success).toBe(true);
    expect(activePersonas()).toHaveLength(7);
  });
});

describe('persona setups', () => {
  const claude: ReadyAgent = { agent: 'claude', credential: 'login' };
  const codex: ReadyAgent = { agent: 'codex', credential: 'login' };
  const aider: ReadyAgent = { agent: 'aider', credential: 'api_key' };
  const opus: Route = { agent: 'claude', model: 'opus', credential: 'login' };
  const routes: PersonaRouteMap = Object.fromEntries(activePersonas().map((p) => [p.id, [opus]]));
  const build = (setup: Parameters<typeof buildPersonaSetup>[0], agents: ReadyAgent[], from = routes) =>
    buildPersonaSetup(setup, { personas: activePersonas(), routes: from, agents });
  const rank = (route: Route | undefined) => getModelInfoForProvider(route!.agent, route!.model)!.rank;

  it('balanced follows each strength, quality goes a step up and saving a step down', () => {
    expect(rank(build('balanced', [claude]).qa![0])).toBe(3);
    expect(rank(build('quality', [claude]).coder![0])).toBe(5);
    expect(rank(build('saving', [claude]).coder![0])).toBe(3);
    // The strongest stays the strongest.
    expect(rank(build('quality', [claude]).architect![0])).toBe(5);
  });

  it('split gives checks to another agent than the code, and needs two', () => {
    const split = build('split', [claude, codex]);
    expect([split.coder![0]!.agent, split.qa![0]!.agent, split.security![0]!.agent]).toEqual([
      'claude',
      'codex',
      'codex',
    ]);
    expect(setupAvailable('split', [claude])).toBe(false);
    expect(build('split', [claude])).toEqual(routes);
  });

  it('puts other agents first behind the first one, and never fills in one that is paid per token', () => {
    const chain = build('balanced', [claude, codex, aider]).coder!;
    expect(chain.map((r) => r.agent)).toEqual(['claude', 'codex', 'claude']);
    expect(withFallbacks([opus], [aider], 4).some((r) => r.agent === 'aider')).toBe(false);
  });

  it('keeps a paid fallback someone chose', () => {
    const paid: Route = { agent: 'claude', model: 'opus', credential: 'api_key' };
    const chain = build('balanced', [claude, codex], { ...routes, coder: [opus, paid] }).coder!;
    expect(chain.at(-1)).toEqual(paid);
  });

  it('adding fallbacks changes no first agent', () => {
    for (const [id, chain] of Object.entries(build('fallbacks', [claude, codex]))) {
      expect(chain[0], id).toEqual(opus);
      expect(
        chain.some((r) => r.agent === 'codex'),
        id,
      ).toBe(true);
    }
  });

  it('own models need one, and nothing else is used then', () => {
    expect(setupAvailable('local', [claude])).toBe(false);
    expect(build('local', [claude])).toEqual(routes);
  });
});

describe('agents that are ready', () => {
  const auth = (authenticated: boolean, method: 'oauth_cli' | 'api_key' = 'oauth_cli') => ({
    authenticated,
    method,
    label: '',
    cliInstalled: true,
    loginCommandHint: '',
  });
  const settings: Parameters<typeof readyAgents>[0] = {
    enabledProviders: ['claude', 'codex', 'antigravity', 'copilot'],
    defaultAgent: 'codex',
    antigravityTermsAcknowledged: false,
    anthropicKeyStored: true,
    openaiKeyStored: true,
    providerAuth: {
      claude: auth(true),
      codex: auth(true, 'api_key'),
      antigravity: auth(true),
      copilot: auth(false),
      aider: auth(true),
      opencode: auth(true),
    },
  };

  it('leaves out what is off, not signed in or not acknowledged; the default one comes first', () => {
    expect(readyAgents(settings, () => true)).toEqual([
      { agent: 'codex', credential: 'api_key' },
      // Signed in, so the key saved beside it is not used.
      { agent: 'claude', credential: 'login' },
    ]);
    expect(readyAgents(settings, (agent) => agent !== 'codex').map((a) => a.agent)).toEqual(['claude']);
  });
});

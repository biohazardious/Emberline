import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentModelId,
  BUILTIN_MODELS,
  KNOWN_AT_RELEASE,
  PROVIDER_REGISTRY,
  coerceModelForProvider,
  getModelCatalog,
  getModelsForProvider,
  isModelValidForProvider,
  isModelOffered,
  modelLabel,
  pickModelForProvider,
  offeredModels,
  rankFromName,
  resolveCliModel,
  selectProviderModelByRank,
  selectSmallModel,
  setModelCatalog,
  type ProviderModelInfo,
} from './runs.js';

function entry(id: string, rank: ProviderModelInfo['rank'], label = id): ProviderModelInfo {
  return {
    id,
    label,
    shortLabel: id,
    rank,
    tier: rank >= 4 ? 'high' : rank === 3 ? 'medium' : 'low',
    badge: '',
    capabilities: ['code'],
    description: '',
    source: 'cli',
  };
}

afterEach(() => setModelCatalog(null));

describe('AgentModelId', () => {
  it('accepts auto and CLI-reported ids', () => {
    expect(AgentModelId.safeParse('auto').success).toBe(true);
    expect(AgentModelId.safeParse('gemini-4-hydrogen-xhigh').success).toBe(true);
  });
  it('rejects ids that are unsafe as one shell word or too long', () => {
    for (const bad of ['a b', '$(x)', 'a+b', '', 'a'.repeat(129)]) {
      expect(AgentModelId.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe('selectSmallModel', () => {
  const list = (...models: ProviderModelInfo[]) => setModelCatalog({ claude: models } as never);
  const said = (id: string, description: string) => ({ ...entry(id, 3), description });

  it('takes the small built-in until a list is read, and the next one after it', () => {
    expect(selectSmallModel('claude')).toBe('haiku');
    expect(selectSmallModel('claude', ['haiku'])).toBe('sonnet');
  });
  it('follows the list when the small model has another name', () => {
    list(entry('opus', 4), entry('sonnet', 3), said('claude-nova-1', 'Fastest for quick answers'));
    expect(selectSmallModel('claude')).toBe('claude-nova-1');
    // Its own words count for more than a known name.
    list(entry('haiku', 2), said('claude-nova-1', 'Fastest for quick answers'));
    expect(selectSmallModel('claude')).toBe('claude-nova-1');
  });
  it('takes the newest of a small family, by its alias where there is one', () => {
    list(entry('claude-haiku-5-5', 2), entry('claude-haiku-6', 2), entry('opus', 4));
    expect(selectSmallModel('claude')).toBe('claude-haiku-6');
    list(entry('claude-haiku-6', 2), entry('haiku', 2));
    expect(selectSmallModel('claude')).toBe('haiku');
  });
  it('still names one when nothing says which is small, a known family first', () => {
    list(entry('claude-nova-1', 3), entry('opus', 4), entry('sonnet', 3));
    expect(selectSmallModel('claude')).toBe('sonnet');
    list(entry('claude-nova-1', 3), entry('claude-zephyr-2', 3));
    expect(selectSmallModel('claude')).toMatch(/^claude-(nova-1|zephyr-2)$/);
  });
  it("leaves out what is gone, typed in or on the person's own server", () => {
    list(
      { ...entry('haiku', 2), missingSince: '2026-12-24T00:00:00.000Z' },
      { ...entry('claude-mini-9', 1), source: 'manual' },
      { ...entry('local/desk/tiny', 1), source: 'local' },
      entry('sonnet', 3),
    );
    expect(selectSmallModel('claude')).toBe('sonnet');
    expect(selectSmallModel('claude', ['sonnet'])).toBe('auto');
  });
});

describe('runtime catalog', () => {
  it('adds catalog entries to the built-ins and validates them', () => {
    setModelCatalog({
      antigravity: [entry('gemini-4-hydrogen-xhigh', 5, 'Gemini 4 Hydrogen (XHigh)')],
    } as never);
    const ids = getModelsForProvider('antigravity').map((m) => m.id);
    expect(ids).toContain('gemini-4-hydrogen-xhigh');
    for (const b of BUILTIN_MODELS.antigravity) expect(ids).toContain(b.id);
    expect(isModelValidForProvider('antigravity', 'gemini-4-hydrogen-xhigh')).toBe(true);
    expect(isModelValidForProvider('claude', 'gemini-4-hydrogen-xhigh')).toBe(false);
    const coerced = coerceModelForProvider('claude', 'gemini-4-hydrogen-xhigh');
    expect(BUILTIN_MODELS.claude.find((m) => m.id === coerced)?.rank).toBe(5);
  });
  it('lets a catalog entry win on label and cliId without duplicating the id', () => {
    setModelCatalog({ claude: [{ ...entry('opus', 4, 'Opus 5'), cliId: 'claude-opus-5' }] } as never);
    const opus = getModelsForProvider('claude').filter((m) => m.id === 'opus');
    expect(opus).toHaveLength(1);
    expect(opus[0]!.label).toBe('Opus 5');
    expect(opus[0]!.cliId).toBe('claude-opus-5');
    expect(modelLabel('claude', 'opus')).toBe('Opus 5');
  });
  it("offers the built-ins until the CLI's list was read, then only what that list has", () => {
    const codex = {
      codex: [entry('gpt-6-astra', 3), { ...entry('gpt-5.5', 3), missingSince: 'x' }],
    } as never;
    setModelCatalog(codex);
    expect(offeredModels('codex').map((m) => m.id)).toContain('luna');
    setModelCatalog(codex, ['codex']);
    expect(offeredModels('codex').map((m) => m.id)).toEqual(['astra', 'gpt-6-astra']);
    // A choice made earlier stays in its picker, and stays valid.
    expect(offeredModels('codex', 'luna').map((m) => m.id)).toEqual(['astra', 'luna', 'gpt-6-astra']);
    expect(isModelValidForProvider('codex', 'luna')).toBe(true);
  });
  it('gives each strength its own model on Codex and Copilot, the newest of its family', () => {
    const found = (id: string) => ({ ...entry(id, 3), ...rankFromName(id, id) });
    setModelCatalog(
      {
        codex: [
          'gpt-6-luna',
          'gpt-5.6-terra',
          'gpt-6.1-terra',
          'gpt-6-sol',
          'gpt-6.1-sol',
          'gpt-6-astra',
        ].map(found),
        copilot: ['claude-haiku-5.5', 'claude-sonnet-5.5', 'claude-opus-5', 'claude-opus-5.5'].map(found),
      } as never,
      ['codex', 'copilot'],
    );
    const picks = (agent: 'codex' | 'copilot', ranks: number[]) =>
      ranks.map((rank) => resolveCliModel(agent, selectProviderModelByRank(agent, rank)));
    expect(picks('codex', [2, 3, 4, 5])).toEqual([
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-6.1-sol',
      'gpt-6-astra',
    ]);
    expect(picks('copilot', [2, 3, 4])).toEqual(['claude-haiku-5.5', 'claude-sonnet-5.5', 'claude-opus-5.5']);
  });
  it('keeps a saved choice of a withdrawn model, and neither offers nor starts it', () => {
    for (const agent of ['codex', 'copilot', 'aider'] as const) {
      const old = agent === 'copilot' ? 'gpt-4o' : 'o3';
      expect(offeredModels(agent).map((m) => m.id)).not.toContain(old);
      expect(offeredModels(agent, old).map((m) => m.id)).toContain(old);
      expect(coerceModelForProvider(agent, old)).toBe(old);
      expect(isModelOffered(agent, old)).toBe(false);
      expect(resolveCliModel(agent, old)).toBeNull();
    }
    // One a person typed in is theirs again.
    setModelCatalog({ aider: [{ ...entry('o3', 3), source: 'manual' }] } as never);
    expect(isModelOffered('aider', 'o3')).toBe(true);
    expect(resolveCliModel('aider', 'o3')).toBe('o3');
  });
  it('offers nothing but Automatic when the CLI named no models', () => {
    setModelCatalog({} as never, ['copilot']);
    expect(offeredModels('copilot')).toEqual([]);
    expect(selectProviderModelByRank('copilot', 4)).toBe('auto');
  });
  it('picks only offered models itself, and keeps what a person chose', () => {
    setModelCatalog(
      { antigravity: [entry('gemini-4-neon-medium', 3), entry('gemini-4-neon-high', 4)] } as never,
      ['copilot', 'antigravity'],
    );
    expect(isModelOffered('antigravity', 'gemini-flash')).toBe(false);
    expect(coerceModelForProvider('antigravity', 'gemini-flash')).toBe('gemini-flash');
    expect(pickModelForProvider('antigravity', 'sonnet')).toBe('gemini-4-neon-medium');
    expect(isModelOffered('antigravity', pickModelForProvider('antigravity', 'gemini-flash'))).toBe(true);
    expect(pickModelForProvider('copilot', 'opus')).toBe('auto');
    expect(pickModelForProvider('claude', 'opus')).toBe('opus');
    expect(isModelOffered('opencode', 'local/llama/gone')).toBe(true);
  });
  it("keeps Claude's aliases and a family the CLI lists", () => {
    setModelCatalog({ antigravity: [entry('gemini-4-argon-high', 4)] } as never, ['claude', 'antigravity']);
    expect(offeredModels('claude')).toEqual(BUILTIN_MODELS.claude);
    expect(offeredModels('antigravity').map((m) => m.id)).toEqual(['argon', 'gemini-4-argon-high']);
  });
  it('restores built-ins only on null', () => {
    setModelCatalog({ antigravity: [entry('x-model', 3)] } as never);
    setModelCatalog(null);
    expect(getModelsForProvider('antigravity')).toEqual(BUILTIN_MODELS.antigravity);
    expect(getModelCatalog().antigravity).toEqual([]);
  });
  it('keeps the registry models pointing at the built-ins, marked builtin', () => {
    expect(PROVIDER_REGISTRY.claude.models).toBe(BUILTIN_MODELS.claude);
    expect(BUILTIN_MODELS.claude.every((m) => m.source === 'builtin')).toBe(true);
  });
  it('lists what each CLI knew at release', () => {
    expect(KNOWN_AT_RELEASE.antigravity).toHaveLength(15);
    expect(KNOWN_AT_RELEASE.antigravity.some((id) => id.startsWith('gemini-4-hydrogen'))).toBe(false);
    expect(KNOWN_AT_RELEASE.antigravity.some((id) => id.startsWith('gemini-4-carbon'))).toBe(false);
    expect(KNOWN_AT_RELEASE.claude).toContain('claude-opus-5');
  });
});

describe('modelLabel', () => {
  it('falls back to the id', () => {
    expect(modelLabel('claude', 'fable')).toBe('Claude Fable');
    expect(modelLabel('claude', 'claude-future-9')).toBe('claude-future-9');
  });
});

describe('rankFromName', () => {
  it('derives rank and tier from the effort suffix', () => {
    expect(rankFromName('gemini-4-hydrogen-xhigh', 'Gemini 4 Hydrogen (XHigh)')).toEqual({
      rank: 5,
      tier: 'high',
    });
    expect(rankFromName('gemini-4-hydrogen-high', 'x')).toEqual({ rank: 4, tier: 'high' });
    expect(rankFromName('gemini-4-hydrogen-medium', 'x')).toEqual({ rank: 3, tier: 'medium' });
    expect(rankFromName('gemini-3.8-flash-low', 'x')).toEqual({ rank: 2, tier: 'low' });
    expect(rankFromName('foo', 'Foo')).toEqual({ rank: 3, tier: 'medium' });
  });
  it('knows the families of names that say no effort', () => {
    const rank = (id: string) => rankFromName(id, id).rank;
    expect(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'].map(rank)).toEqual([5, 4, 3, 2]);
    expect(['claude-fable-5.1', 'claude-opus-5.5', 'claude-haiku-5.5'].map(rank)).toEqual([5, 4, 2]);
    expect(rank('gpt-5.4-nano')).toBe(2);
    // The effort comes first where a name has one, and `mini` is no part of `gemini`.
    expect(rank('claude-opus-5-5-low')).toBe(2);
    expect(rank('gemini-pro-orchestrator')).toBe(3);
  });
});

describe('resolveCliModel', () => {
  it('maps a built-in family to the highest-ranked catalog entry', () => {
    setModelCatalog({
      antigravity: [
        entry('gemini-4-argon-low', 2),
        entry('gemini-4-argon-medium', 3),
        entry('gemini-4-argon-high', 4),
      ],
    } as never);
    expect(resolveCliModel('antigravity', 'argon')).toBe('gemini-4-argon-high');
  });
  it('on a Gemini API key leaves out the Antigravity models that need the Google sign-in', () => {
    setModelCatalog({
      antigravity: [
        entry('gemini-pro-orchestrator', 5),
        entry('gemini-helium-high', 5),
        entry('claude-opus-5-5-high', 5),
        entry('gemini-4-carbon-high', 4),
      ],
    } as never);
    const onKey = (id: string) => resolveCliModel('antigravity', id, 'api_key');
    expect(onKey('gemini-4-carbon-high')).toBe('gemini-4-carbon-high');
    expect(onKey('gemini-helium-high')).toBeNull();
    expect(onKey('claude-opus-5-5-high')).toBeNull();
    expect(onKey('gemini-pro')).toBeNull();
    expect(resolveCliModel('antigravity', 'claude-opus-5-5-high', 'login')).toBe('claude-opus-5-5-high');
  });
  it('on equal rank and version, prefers the shorter id', () => {
    setModelCatalog({
      antigravity: [entry('gemini-4-argon-high-preview', 4), entry('gemini-4-argon-high', 4)],
    } as never);
    expect(resolveCliModel('antigravity', 'argon')).toBe('gemini-4-argon-high');
  });
  it('never takes a model with another name for the family', () => {
    setModelCatalog({
      antigravity: [
        entry('gemini-pro-orchestrator', 3),
        entry('gemini-pro-orchestrator-argon', 3),
        entry('gemini-4-flash-lite-high', 4),
      ],
      codex: [entry('o3-mini', 3), entry('gpt-4o-mini', 2)],
      copilot: [entry('gpt-4o-mini', 2), entry('claude-opus-4.5', 3)],
    } as never);
    for (const id of ['gemini-pro', 'argon', 'gemini-flash'])
      expect(resolveCliModel('antigravity', id), id).toBeNull();
    expect(resolveCliModel('antigravity', 'gemini-flash-lite')).toBe('gemini-4-flash-lite-high');
    expect(resolveCliModel('codex', 'o3')).toBeNull();
    expect(resolveCliModel('codex', 'gpt-4o')).toBeNull();
    expect(resolveCliModel('copilot', 'gpt-4o')).toBeNull();
    expect(resolveCliModel('copilot', 'opus')).toBe('claude-opus-4.5');
  });
  it('picks a model of the wanted strength from the list agy 1.6.2 gives a Google account', () => {
    const levels = { low: 2, medium: 3, high: 4, xhigh: 5 } as const;
    const family = (name: string, ...efforts: (keyof typeof levels)[]) =>
      efforts.map((e) => entry(`${name}-${e}`, levels[e]));
    setModelCatalog(
      {
        antigravity: [
          ...family('gemini-4-neon', 'high', 'xhigh', 'medium', 'low'),
          ...family('gemini-4-carbon', 'medium', 'high', 'low'),
          ...family('gemini-helium', 'high', 'xhigh', 'medium', 'low'),
          ...family('gemini-4-hydrogen', 'high', 'xhigh', 'medium', 'low'),
          entry('gemini-pro-orchestrator-neon', 3),
          entry('gemini-pro-orchestrator', 3),
          ...family('claude-opus-5-5', 'low', 'medium', 'high'),
          ...family('claude-sonnet-5-5', 'low', 'medium', 'high'),
        ],
      } as never,
      ['antigravity'],
    );
    // None of the names Emberline ships with is on this list any more.
    for (const { id } of BUILTIN_MODELS.antigravity)
      expect(resolveCliModel('antigravity', id), id).toBeNull();
    // A saved choice of one is marked as not offered, and stays.
    for (const id of ['gemini-pro', 'gemini-flash']) {
      expect(isModelOffered('antigravity', id), id).toBe(false);
      expect(coerceModelForProvider('antigravity', id), id).toBe(id);
    }
    const picks = [2, 3, 4, 5].map((rank) => selectProviderModelByRank('antigravity', rank));
    expect(picks).toEqual([
      'gemini-4-neon-low',
      'gemini-4-neon-medium',
      'gemini-4-neon-high',
      'gemini-4-neon-xhigh',
    ]);
    for (const id of picks) expect(resolveCliModel('antigravity', id)).toBe(id);
    expect(pickModelForProvider('antigravity', 'opus', 'coder')).toBe('gemini-4-neon-high');
  });
  it('on equal rank, picks the newest version, comparing version numbers as numbers', () => {
    setModelCatalog({
      antigravity: [
        entry('gemini-3.8-flash-high', 4),
        entry('gemini-4-flash-high', 4),
        entry('gemini-3.10-flash-high', 4),
      ],
    } as never);
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBe('gemini-4-flash-high');
    setModelCatalog({
      antigravity: [entry('gemini-3.8-flash-high', 4), entry('gemini-3.10-flash-high', 4)],
    } as never);
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBe('gemini-3.10-flash-high');
    // Copilot lists Claude versions with dots: Opus 4.5 is newer than Opus 4.
    setModelCatalog({
      copilot: [entry('claude-opus-4', 3), entry('claude-opus-4.5', 3), entry('claude-sonnet-4.5', 3)],
    } as never);
    expect(resolveCliModel('copilot', 'opus')).toBe('claude-opus-4.5');
    // An id with a version is newer than one without.
    setModelCatalog({
      antigravity: [entry('gemini-pro-orchestrator-argon', 4), entry('gemini-4-argon-high', 4)],
    } as never);
    expect(resolveCliModel('antigravity', 'argon')).toBe('gemini-4-argon-high');
  });
  it('reads a date stamp as a date, not a version number', () => {
    // claude-sonnet-4-20250514 is Sonnet 4, older than Sonnet 4.5 whatever its date says.
    setModelCatalog({
      copilot: [entry('claude-sonnet-4-20250514', 3), entry('claude-sonnet-4-5-20250929', 3)],
    } as never);
    expect(resolveCliModel('copilot', 'sonnet')).toBe('claude-sonnet-4-5-20250929');
  });
  it('on an equal version, picks the newer date', () => {
    setModelCatalog({
      copilot: [entry('claude-sonnet-4-5-20250929', 3), entry('claude-sonnet-4-5-20251101', 3)],
    } as never);
    expect(resolveCliModel('copilot', 'sonnet')).toBe('claude-sonnet-4-5-20251101');
  });
  it('rank still comes before version', () => {
    setModelCatalog({
      antigravity: [entry('gemini-3.8-flash-high', 4), entry('gemini-4-flash-low', 2)],
    } as never);
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBe('gemini-3.8-flash-high');
  });
  it('never lets a hand-added entry take over a built-in family', () => {
    const manual = (id: string, rank: ProviderModelInfo['rank']) => ({
      ...entry(id, rank),
      source: 'manual' as const,
    });
    // Typing in a Gemini 5 id must not move gemini-pro routes.
    setModelCatalog({
      antigravity: [manual('gemini-5-pro-preview', 5), manual('gemini-5-flash', 5)],
    } as never);
    expect(resolveCliModel('antigravity', 'gemini-pro')).toBeNull();
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBeNull();
    // The typed-in id itself still launches as typed.
    expect(resolveCliModel('antigravity', 'gemini-5-pro-preview')).toBe('gemini-5-pro-preview');
    // Next to a discovered family member, the discovered one wins even at a lower rank.
    setModelCatalog({
      antigravity: [entry('gemini-4-argon-medium', 3), manual('gemini-5-argon-xhigh', 5)],
    } as never);
    expect(resolveCliModel('antigravity', 'argon')).toBe('gemini-4-argon-medium');
  });
  it('never uses an entry Antigravity stopped listing: agy refuses the run', () => {
    const gone = (id: string, rank: ProviderModelInfo['rank']) => ({
      ...entry(id, rank),
      missingSince: '2026-11-15T10:00:00.000Z',
    });
    setModelCatalog({
      antigravity: [gone('gemini-4-argon-high', 4), entry('gemini-4-argon-medium', 3)],
    } as never);
    expect(resolveCliModel('antigravity', 'argon')).toBe('gemini-4-argon-medium');
    setModelCatalog({ antigravity: [gone('gemini-3.8-flash-high', 4)] } as never);
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBeNull();
    // Named by its own id it is gone all the same.
    expect(resolveCliModel('antigravity', 'gemini-3.8-flash-high')).toBeNull();
    // Codex runs models it does not list, so an id somebody chose stays.
    setModelCatalog({ codex: [gone('gpt-5.5', 3)] } as never);
    expect(resolveCliModel('codex', 'gpt-5.5')).toBe('gpt-5.5');
  });
  it("passes aider's own aliases through as they are", () => {
    setModelCatalog({ aider: [entry('anthropic/claude-3-sonnet-20240229', 3)] } as never);
    expect(resolveCliModel('aider', 'sonnet')).toBe('sonnet');
    expect(resolveCliModel('aider', 'gpt-6.2-sol')).toBe('gpt-6.2-sol');
  });
  it('matches a family by ordered tokens with gaps', () => {
    setModelCatalog({
      antigravity: [
        entry('gemini-3.8-flash-low', 2),
        entry('gemini-3.8-flash-medium', 3),
        entry('gemini-3.8-flash-high', 4),
      ],
    } as never);
    expect(resolveCliModel('antigravity', 'gemini-flash')).toBe('gemini-3.8-flash-high');
    expect(resolveCliModel('antigravity', 'gemini-flash-lite')).toBeNull();
  });
  it('returns null with no family entry', () => {
    expect(resolveCliModel('antigravity', 'argon')).toBeNull();
  });
  it('passes Claude aliases and catalog ids through, honouring cliId', () => {
    expect(resolveCliModel('claude', 'fable')).toBe('fable');
    setModelCatalog({ claude: [{ ...entry('claude-opus-5', 4), cliId: 'opus5' }] } as never);
    expect(resolveCliModel('claude', 'claude-opus-5')).toBe('opus5');
  });
});

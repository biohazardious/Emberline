import { FactorySettings } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { isMcpDraftDirty, mcpDraftFrom } from './settingsDraft';

function makeSettings(overrides: Partial<FactorySettings> = {}): FactorySettings {
  const defaultChain = [{ agent: 'claude' as const, model: 'opus' as const, credential: 'login' as const }];
  return FactorySettings.parse({
    personaRoutes: {
      product_owner: defaultChain,
      architect: defaultChain,
      ui_ux: defaultChain,
      coder: defaultChain,
      dba: defaultChain,
      qa: defaultChain,
      security: defaultChain,
    },
    ...overrides,
  });
}

describe('settingsDraft', () => {
  describe('mcpDraftFrom & isMcpDraftDirty', () => {
    it('detects MCP server and skill plugin edits', () => {
      const settings = makeSettings();
      const draft = mcpDraftFrom(settings);
      expect(isMcpDraftDirty(draft, settings)).toBe(false);

      const toggledMcp = draft.mcpServers.map((s, i) => (i === 0 ? { ...s, enabled: !s.enabled } : s));
      expect(isMcpDraftDirty({ ...draft, mcpServers: toggledMcp }, settings)).toBe(true);

      const toggledSkills = draft.skillPlugins.map((s, i) => (i === 0 ? { ...s, enabled: !s.enabled } : s));
      expect(isMcpDraftDirty({ ...draft, skillPlugins: toggledSkills }, settings)).toBe(true);
    });
  });
});

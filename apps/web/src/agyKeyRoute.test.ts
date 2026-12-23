import { describe, expect, it } from 'vitest';
import { defaultRoute } from './components/settings/settingsMeta';

describe('defaultRoute', () => {
  const on = (agent: 'claude' | 'codex' | 'antigravity', credential: 'login' | 'api_key' | 'credits') => ({
    agent,
    model: 'auto' as const,
    credential,
  });

  it("keeps the credential, but another agent's API key never puts Antigravity on its paid key", () => {
    expect(defaultRoute('codex', 'auto', on('claude', 'api_key')).credential).toBe('api_key');
    expect(defaultRoute('antigravity', 'auto', on('claude', 'api_key')).credential).toBe('login');
    expect(defaultRoute('antigravity', 'auto', on('antigravity', 'api_key')).credential).toBe('api_key');
    expect(defaultRoute('claude', 'auto', on('antigravity', 'credits')).credential).toBe('login');
  });
});

import type { Run } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { answerErrorText } from './answer';
import { formatAgentDisplayName } from './agentLabel';
import { handoffCandidates } from './handoffCandidates';
import { recoverErrorText } from './holdRecovery';

// Gemini CLI is no longer a provider; old runs keep `agent: 'gemini'` as a plain string.
const geminiRun = {
  agent: 'gemini',
  model: 'gemini-pro',
  credential: 'api_key',
  routes: [
    { agent: 'gemini', model: 'gemini-pro', credential: 'api_key' },
    { agent: 'claude', model: 'opus', credential: 'login' },
  ],
  routeIndex: 0,
  persona: 'coder',
} as unknown as Run;

describe('an old Gemini CLI run', () => {
  it('is labelled as removed, not as Claude', () => {
    expect(formatAgentDisplayName('gemini')).toBe('Gemini CLI (removed)');
  });

  it("words core's agent_removed refusal of a recover or an answer exactly", () => {
    const copy = 'Gemini CLI is no longer supported. Hand this run off to another agent.';
    expect(recoverErrorText('agent_removed', '')).toBe(copy);
    expect(recoverErrorText('agent_removed', copy)).toBe(copy);
    expect(answerErrorText('agent_removed', copy)).toBe(copy);
  });

  it('offers handoffs to the routes that still exist, never back to Gemini', () => {
    const settings = {
      personaRoutes: { coder: [{ agent: 'claude', model: 'sonnet', credential: 'login' }] },
      enabledProviders: ['claude'],
      anthropicKeyStored: false,
      openaiKeyStored: false,
      geminiKeyStored: true,
    } as unknown as Parameters<typeof handoffCandidates>[1];
    const agents = handoffCandidates(geminiRun, settings).map((c) => c.route.agent);
    expect(agents).not.toContain('gemini');
    expect(agents).toContain('claude');
  });
});

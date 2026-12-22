import {
  type AgentId,
  type AgentModelId,
  type AgentPersona,
  PROVIDER_REGISTRY,
  type ProviderLoginResponse,
  type StartCheck,
} from '@emberline/protocol';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { clockTime } from '../../runStatus';
import './composer.css';

export interface StartChoice {
  persona: AgentPersona;
  agent?: AgentId;
  model?: AgentModelId;
  ticketId?: string;
  projectId?: string;
}

export const agentName = (agent: AgentId): string => PROVIDER_REGISTRY[agent].shortLabel;

/** What the choice would run on now, asked again while it is on screen. */
export function useStartCheck({ persona, agent, model, ticketId, projectId }: StartChoice) {
  const query = new URLSearchParams({ persona });
  if (agent) query.set('agent', agent);
  if (model && model !== 'auto') query.set('model', model);
  if (ticketId) query.set('ticketId', ticketId);
  if (projectId) query.set('projectId', projectId);
  return useApi<StartCheck>(`/api/start-check?${query}`, 5_000);
}

/** One sentence on why the task would not run at once. */
export function startProblemText({ route, problem }: StartCheck, now = Date.now()): string | null {
  const name = agentName(route.agent);
  switch (problem?.kind) {
    case 'not_installed':
      if (problem.installing) return `Installing ${name}. This can take a few minutes.`;
      return problem.error
        ? `${name} is not installed: the last try failed.`
        : `${name} is not installed, so this task can't run yet.`;
    case 'signed_out':
      return `${name} is not signed in, so this task can't run yet.`;
    case 'usage_limit':
      return problem.until
        ? `This task will wait until ${clockTime(problem.until, now)}. ${name} has reached its usage limit.`
        : `This task will wait. ${name} has reached its usage limit and has not said when it resets.`;
    case 'no_local_model':
      return problem.localOnly
        ? "This project uses only local models, and none is ready, so this task can't run yet."
        : `${name} works with a model on your own server, and none is ready yet.`;
    case 'server_away':
      return `This task will wait. ${problem.reason}`;
    case 'server_busy':
      return `This task will wait. ${problem.name} takes ${problem.max === 1 ? 'one task' : `${problem.max} tasks`} at a time.`;
    case 'no_slot':
      return `This task will wait for a free slot. ${problem.max === 1 ? 'The only one is' : `All ${problem.max} are`} in use.`;
    default:
      return null;
  }
}

/** Why the task can't start now, with the way to change that beside it. */
export function StartNotice({
  check,
  onRefresh,
  onUse,
}: {
  check: StartCheck;
  onRefresh: () => Promise<void>;
  /** Picks another agent; absent where the agent can't be picked. */
  onUse?: (route: NonNullable<StartCheck['instead']>) => void;
}) {
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const text = startProblemText(check);
  if (!text || !check.problem) return null;
  const { problem, instead } = check;
  const { agent } = check.route;

  const fix = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
    await onRefresh();
  };
  const signIn = () =>
    fix(async () => {
      // Google's terms are accepted on its row in Settings, never on the way past.
      if (agent === 'antigravity') return navigate('/settings?tab=providers');
      const { terminal } = await api<ProviderLoginResponse>('/api/factory/provider-login', 'POST', {
        provider: agent,
      });
      navigate(`/terminals/${terminal.id}`);
    });

  return (
    <div className="start-notice" role="status">
      <p>{text}</p>
      <div className="start-notice-actions">
        {problem.kind === 'not_installed' && !problem.installing && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void fix(() => api(`/api/toolchain/${agent}/action`, 'POST', { action: 'install' }))
            }
          >
            {busy ? 'Installing…' : `Install ${agentName(agent)}`}
          </button>
        )}
        {problem.kind === 'signed_out' && agent !== 'aider' && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void signIn()}>
            Sign in to {agentName(agent)}
          </button>
        )}
        {problem.kind === 'signed_out' && agent === 'aider' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/settings?tab=providers')}>
            Add an API key
          </button>
        )}
        {(problem.kind === 'no_local_model' || problem.kind === 'server_away') && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/settings?tab=local-models')}>
            Local models
          </button>
        )}
        {problem.kind === 'no_slot' && problem.canRaise && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void fix(() => api('/api/scheduler', 'PATCH', { maxConcurrentRuns: problem.max + 1 }))
            }
          >
            Allow {problem.max + 1} at once
          </button>
        )}
        {instead && onUse && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onUse(instead)}>
            Use {agentName(instead.agent)} instead
          </button>
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

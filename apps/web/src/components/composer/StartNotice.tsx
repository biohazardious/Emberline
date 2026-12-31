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
import { dateLocale, t } from '../../i18n';

export interface StartChoice {
  persona: AgentPersona;
  agent?: AgentId;
  model?: AgentModelId;
  ticketId?: string;
  projectId?: string;
  /** Instead of a project: a plan across this group. */
  groupId?: string;
}

export const agentName = (agent: AgentId): string => PROVIDER_REGISTRY[agent].shortLabel;

/** What the choice would run on now, asked again while it is on screen. */
export function useStartCheck({ persona, agent, model, ticketId, projectId, groupId }: StartChoice) {
  const query = new URLSearchParams({ persona });
  if (agent) query.set('agent', agent);
  if (model && model !== 'auto') query.set('model', model);
  if (ticketId) query.set('ticketId', ticketId);
  if (groupId) query.set('groupId', groupId);
  else if (projectId) query.set('projectId', projectId);
  return useApi<StartCheck>(`/api/start-check?${query}`, 5_000);
}

/** One sentence on why the task would not run at once. */
export function startProblemText({ route, problem }: StartCheck, now = Date.now()): string | null {
  const name = agentName(route.agent);
  switch (problem?.kind) {
    case 'not_installed':
      if (problem.installing) return t('Installing {name}. This can take a few minutes.', { name });
      return problem.error
        ? t('{name} is not installed: the last try failed.', { name })
        : t("{name} is not installed, so this task can't run yet.", { name });
    case 'signed_out':
      return t("{name} is not signed in, so this task can't run yet.", { name });
    case 'usage_limit':
      return problem.until
        ? t('This task will wait until {clockTime}. {name} has reached its usage limit.', {
            clockTime: clockTime(problem.until, now),
            name,
          })
        : t('This task will wait. {name} has reached its usage limit and has not said when it resets.', {
            name,
          });
    case 'cost_limit':
      return t(
        problem.ofProject
          ? 'This task will wait until {day}: it would run on an API key, and the monthly cost limit of this project is reached.'
          : 'This task will wait until {day}: it would run on an API key, and the monthly cost limit is reached.',
        { day: new Date(problem.until).toLocaleDateString(dateLocale, { day: 'numeric', month: 'long' }) },
      );
    case 'no_local_model':
      return problem.localOnly
        ? t("This project uses only local models, and none is ready, so this task can't run yet.")
        : t('{name} works with a model on your own server, and none is ready yet.', { name });
    case 'server_away':
      return t('This task will wait. {reason}', { reason: problem.reason });
    case 'server_busy':
      return problem.max === 1
        ? t('This task will wait. {name} takes one task at a time.', { name: problem.name })
        : t('This task will wait. {name} takes {max} tasks at a time.', {
            name: problem.name,
            max: problem.max,
          });
    case 'finishing':
      return t('This task will wait: the agents finish what they do and nothing new starts.');
    case 'disk':
      return t(
        "This task will wait: the server's disk is almost full. It starts by itself once there is room.",
      );
    case 'no_slot':
      return problem.max === 1
        ? t('This task will wait for a free slot. The only one is in use.')
        : t('This task will wait for a free slot. All {max} are in use.', { max: problem.max });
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
            {busy ? t('Installing…') : t('Install {agentName}', { agentName: agentName(agent) })}
          </button>
        )}
        {problem.kind === 'signed_out' && agent !== 'aider' && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void signIn()}>
            {t('Sign in to {agentName}', { agentName: agentName(agent) })}
          </button>
        )}
        {problem.kind === 'signed_out' && agent === 'aider' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/settings?tab=providers')}>
            {t('Add an API key')}
          </button>
        )}
        {(problem.kind === 'no_local_model' || problem.kind === 'server_away') && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/settings?tab=local-models')}>
            {t('Local models')}
          </button>
        )}
        {problem.kind === 'cost_limit' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/settings?tab=quota')}>
            {t('Change the limit')}
          </button>
        )}
        {problem.kind === 'finishing' && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void fix(() => api('/api/scheduler', 'PATCH', { finishing: false }))}
          >
            {t('Start tasks again')}
          </button>
        )}
        {problem.kind === 'disk' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/?clean=runs')}>
            {t('Clean up finished runs')}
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
            {t('Allow {max} at once', { max: problem.max + 1 })}
          </button>
        )}
        {instead && onUse && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onUse(instead)}>
            {t('Use {agentName} instead', { agentName: agentName(instead.agent) })}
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

import type { FactorySettings, ModelEndpoint } from '@emberline/protocol';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { TOLD_MS, useApi } from '../../hooks/useApi';
import { useModelEndpoints } from '../../hooks/useSettingsQueries';
import { settingsPath } from '../settings/sections';
import { t, tx } from '../../i18n';

/** Whether a run could start now: an agent that is on and signed in, or a model server that answers. */
export function agentConnected(
  settings: Pick<FactorySettings, 'enabledProviders' | 'providerAuth'>,
  servers: readonly Pick<ModelEndpoint, 'lastCheck'>[],
): boolean {
  return (
    settings.enabledProviders.some(
      // OpenCode works only on servers of your own, which are counted by themselves.
      (id) => id !== 'opencode' && settings.providerAuth?.[id]?.authenticated,
    ) || servers.some((s) => s.lastCheck?.reachable && !s.lastCheck.problem)
  );
}

interface Step {
  title: string;
  help: string;
  done: boolean;
  /** `main` is the class of its first button: filled only for the step that is next. */
  actions: (main: string) => ReactNode;
}

/**
 * What a new installation needs before its first task. Every tick is read from what is there, so it
 * can be left and picked up on any device; the first run ends it.
 */
export function FirstSteps({
  hasProject,
  onNewProject,
  onNewTask,
}: {
  hasProject: boolean;
  onNewProject: () => void;
  onNewTask: () => void;
}) {
  const settings = useApi<FactorySettings>('/api/factory/settings', TOLD_MS);
  const servers = useModelEndpoints();
  if (!settings.data || servers.loading) return null;

  const steps: Step[] = [
    {
      title: t('Connect an agent'),
      help: t('Sign in with your subscription or a key, or use a model on a computer of your own.'),
      done: agentConnected(settings.data, servers.data ?? []),
      actions: (main) => (
        <>
          <Link href={settingsPath('providers')} className={main}>
            {t('Sign in to an agent')}
          </Link>
          <Link href={settingsPath('local-models')} className="btn btn-ghost">
            {t('Use a local model')}
          </Link>
        </>
      ),
    },
    {
      title: t('Add a project'),
      help: t('Clone a repository, use a folder you already have, or start a new one.'),
      done: hasProject,
      actions: (main) => (
        <button id="open-project-wizard" type="button" className={main} onClick={onNewProject}>
          {t('Add project')}
        </button>
      ),
    },
    {
      title: t('Start a task'),
      help: t('Describe it in a sentence or two. The agent works in its own branch until you merge.'),
      done: false,
      actions: (main) => (
        <button type="button" className={main} disabled={!hasProject} onClick={onNewTask}>
          {t('New task')}
        </button>
      ),
    },
  ];
  const next = steps.findIndex((s) => !s.done);

  return (
    <section className="first-steps" aria-labelledby="first-steps">
      <h2 id="first-steps">{t('Three steps to your first task')}</h2>
      <ol className="ui-card">
        {steps.map((step, i) => (
          <li
            key={step.title}
            data-done={step.done || undefined}
            aria-current={i === next ? 'step' : undefined}
          >
            <span className="first-step-mark" aria-hidden>
              {step.done ? <Check className="icon" /> : i + 1}
            </span>
            <div>
              <h3>
                {step.title}
                {step.done && <span className="sr-only"> {t('(done)')}</span>}
              </h3>
              {!step.done && <p className="muted">{step.help}</p>}
            </div>
            {!step.done && (
              <div className="actions">{step.actions(i === next ? 'btn btn-primary' : 'btn')}</div>
            )}
          </li>
        ))}
      </ol>
      <p className="muted first-steps-help">
        {tx('New here? <intro>See the introduction</intro> or <help>open Help</help>.', {
          intro: <Link href="/welcome" />,
          help: <Link href="/help" />,
        })}
      </p>
    </section>
  );
}

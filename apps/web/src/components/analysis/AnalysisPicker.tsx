import {
  type AgentId,
  ANALYSIS_SCOPES,
  type AnalysesView,
  type AnalysisScope,
  type AnalysisSummary,
  type AnalysisTopic,
  type AssistantRoute,
  DEEP_TOPICS,
  isScanTopic,
  SCAN_TOPICS,
  START_WORK,
  type StartAnalysisBody,
  type StartWork,
} from '@emberline/protocol';
import { type FormEvent, useId, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { SCOPE_TEXT, TOPIC_TEXT } from '../../analysisText';
import { t } from '../../i18n';
import { projectSettingsPath } from '../../projectSettingsSections';
import { agentName } from '../composer/StartNotice';
import { settingsPath } from '../settings/sections';
import { Select } from '../ui/Select';

const SCANNERS = { packages: 'Trivy', keys: 'Gitleaks', code: 'Semgrep' } as const;
const WORK_TEXT: Record<StartWork, string> = {
  none: t('Nothing, I choose myself'),
  urgent: t('The urgent ones'),
  important: t('The urgent and important ones'),
  all: t('All of them'),
};
const ALL: readonly AnalysisTopic[] = [...SCAN_TOPICS, ...DEEP_TOPICS];

/** What to look for, and who reads. */
export function AnalysisPicker({
  projectId,
  view,
  onStarted,
}: {
  projectId: string;
  view: AnalysesView;
  onStarted: (analysis: AnalysisSummary) => void;
}) {
  const workId = useId();
  const reads = view.automatic !== null;
  const possible = ALL.filter((topic) => reads || isScanTopic(topic));
  const [topics, setTopics] = useState<ReadonlySet<AnalysisTopic>>(() => {
    const last = view.last?.topics.filter((topic) => possible.includes(topic)) ?? [];
    return new Set(last.length > 0 ? last : possible);
  });
  const [explain, setExplain] = useState(view.last?.explain ?? true);
  const [route, setRoute] = useState<AssistantRoute | null>(() => {
    const last = view.last?.route;
    return last && view.agents.some((a) => a.agent === last.agent) ? last : null;
  });
  const [startWork, setStartWork] = useState<StartWork>(view.last?.startWork ?? 'none');
  const [scope, setScope] = useState<AnalysisScope>(view.last?.scope ?? 'changes');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = possible.filter((topic) => topics.has(topic));
  const scans = chosen.some(isScanTopic);
  const explains = reads && scans && explain;
  const asks = explains || chosen.some((topic) => !isScanTopic(topic));
  const all = chosen.length === possible.length;

  const start = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const body: StartAnalysisBody = {
      topics: chosen,
      explain: explains,
      route: asks ? route : null,
      startWork: reads ? startWork : 'none',
      scope,
    };
    try {
      onStarted(await api<AnalysisSummary>(`/api/projects/${projectId}/analyses`, 'POST', body));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const toggle = (topic: AnalysisTopic) =>
    setTopics((now) => {
      const next = new Set(now);
      if (!next.delete(topic)) next.add(topic);
      return next;
    });
  const list = (offered: readonly AnalysisTopic[], disabled = false) => (
    <div className="analysis-card">
      {offered.map((topic) => (
        <label key={topic} className="analysis-choice">
          <input
            type="checkbox"
            checked={!disabled && topics.has(topic)}
            disabled={disabled}
            onChange={() => toggle(topic)}
          />
          <span>
            <strong>{TOPIC_TEXT[topic].name}</strong>
            <span className="muted small">{TOPIC_TEXT[topic].about}</span>
          </span>
          {isScanTopic(topic) && <span className="muted small">{SCANNERS[topic]}</span>}
        </label>
      ))}
    </div>
  );

  return (
    <form className="analysis-picker" onSubmit={(e) => void start(e)}>
      <div className="analysis-head">
        <h2>{t('What should be looked at?')}</h2>
        <button type="button" className="btn btn-sm" onClick={() => setTopics(new Set(all ? [] : possible))}>
          {all ? t('Clear selection') : t('Select all')}
        </button>
      </div>
      <div className="analysis-kinds">
        <section>
          <h3>{t('Quick scans')}</h3>
          <p className="muted">{t('Without AI, so they use no tokens.')}</p>
          {list(SCAN_TOPICS)}
        </section>
        <section>
          <h3>{t('Deep analysis')}</h3>
          {reads ? (
            <p className="muted">
              {t('An agent reads the project, which uses tokens. It does not change your files.')}
            </p>
          ) : (
            <p className="muted">
              {t('This needs an agent that is ready.')}{' '}
              <Link href={settingsPath('providers')}>{t('Set up an agent')}</Link>
            </p>
          )}
          {list(DEEP_TOPICS, !reads)}
        </section>
      </div>
      {view.canCompare && chosen.some((topic) => !isScanTopic(topic)) && (
        <fieldset className="analysis-scope">
          <legend>{t('How much should the agent read?')}</legend>
          <div className="analysis-card">
            {ANALYSIS_SCOPES.map((which) => (
              <label key={which} className="analysis-choice">
                <input
                  type="radio"
                  name="analysis-scope"
                  checked={scope === which}
                  onChange={() => setScope(which)}
                />
                <span>
                  <strong>{SCOPE_TEXT[which].name}</strong>
                  <span className="muted small">{SCOPE_TEXT[which].about}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {reads && scans && (
        <label className="analysis-choice analysis-explain">
          <input type="checkbox" checked={explain} onChange={() => setExplain(!explain)} />
          <span>
            <strong>{t('An agent explains the scans in plain words')}</strong>
            <span className="muted small">
              {t('It also sorts them by importance and puts false alarms aside.')}{' '}
              {t('It reads every result, which uses tokens: several hundred thousand in a large project.')}
            </span>
          </span>
        </label>
      )}
      {asks && <Reader view={view} route={route} onChange={setRoute} />}
      {reads && (
        <div className="analysis-reader">
          <label htmlFor={workId}>{t('Start fixing when it is done:')}</label>
          <Select
            id={workId}
            className="input"
            value={startWork}
            onChange={(value) => setStartWork(value as StartWork)}
          >
            {START_WORK.map((which) => (
              <option key={which} value={which}>
                {WORK_TEXT[which]}
              </option>
            ))}
          </Select>
          {startWork !== 'none' && (
            <p className="muted small">
              {t('Each finding becomes a task, and agents work on them in turn. This uses tokens.')}
            </p>
          )}
        </div>
      )}
      {chosen.some((topic) => !isScanTopic(topic)) && (
        <p className="muted analysis-limit">
          {view.settings.maxFindings === 1
            ? t('For each topic the agent writes down 1 new finding at most, or none when all is well.')
            : t(
                'For each topic the agent writes down {n} new findings at most. It may be fewer, or none when all is well.',
                { n: view.settings.maxFindings },
              )}{' '}
          <Link href={projectSettingsPath(projectId, 'analysis')}>{t('Change')}</Link>
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="analysis-foot">
        <button type="submit" className="btn btn-primary" disabled={busy || chosen.length === 0}>
          {chosen.length === 0
            ? t('Choose at least one')
            : chosen.length === 1
              ? t('Start 1 analysis')
              : t('Start {n} analyses', { n: chosen.length })}
        </button>
      </div>
    </form>
  );
}

function Reader({
  view,
  route,
  onChange,
}: {
  view: AnalysesView;
  route: AssistantRoute | null;
  onChange: (route: AssistantRoute | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const models = view.agents.find((a) => a.agent === route?.agent)?.models ?? [];
  const nameOf = (agent: AgentId) => (agent === 'opencode' ? t('Local model') : agentName(agent));
  const model = models.find((m) => m.id === route?.model)?.label;
  if (!open)
    return (
      <p className="analysis-reader">
        <span className="muted">{t('Agent:')}</span>{' '}
        {route ? [nameOf(route.agent), model].filter(Boolean).join(' ') : view.automatic}
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>
          {t('Change')}
        </button>
      </p>
    );
  return (
    <div className="analysis-reader">
      <span className="muted" id={id}>
        {t('Agent:')}
      </span>
      <Select
        className="input"
        aria-labelledby={id}
        value={route?.agent ?? ''}
        onChange={(value) => {
          const agent = view.agents.find((a) => a.agent === value);
          onChange(
            agent
              ? {
                  agent: agent.agent,
                  // A local model is always one by name.
                  model: agent.agent === 'opencode' ? (agent.models[0]?.id ?? 'auto') : 'auto',
                }
              : null,
          );
        }}
      >
        <option value="">{t('Automatic')}</option>
        {view.agents.map(({ agent }) => (
          <option key={agent} value={agent}>
            {nameOf(agent)}
          </option>
        ))}
      </Select>
      {route && (
        <Select
          className="input"
          aria-label={t('Model')}
          value={route.model}
          onChange={(value) => onChange({ ...route, model: value })}
        >
          {route.agent !== 'opencode' && <option value="auto">{t('Automatic')}</option>}
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

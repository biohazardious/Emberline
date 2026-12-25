import type {
  Project,
  ProjectSummaryAverages,
  ProjectSummaryMode,
  ProjectSummaryResponse,
  UpdateProjectSummaryBody,
} from '@emberline/protocol';
import { PROJECT_NOTES_MAX } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { formatAgentDisplayName } from '../../agentLabel';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { saySaved } from '../../savedNotice';
import { useKeptText } from '../../keptDrafts';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { Disclosure } from '../ui/Disclosure';
import { SettingRow } from '../ui/SettingRow';
import { GateRadios } from './ProjectGatesSection';

/** What every agent is told about the project when its task starts, and whether that helps. */
export function ProjectSummarySection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/summary`;
  const summary = useApi<ProjectSummaryResponse>(url, 60_000);
  /** Null while the stored notes are shown unchanged. */
  const [draft, setDraft] = useKeptText(`project/${project.id}/agents/notes`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data } = summary;

  const save = async (patch: UpdateProjectSummaryBody) => {
    setSaving(true);
    setError(undefined);
    try {
      summary.setData(await api<ProjectSummaryResponse>(url, 'PATCH', patch));
      if (patch.notes !== undefined) setDraft(null);
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };
  const saveNotes = (e: FormEvent) => {
    e.preventDefault();
    if (draft !== null) void save({ notes: draft });
  };

  return (
    <section className="project-settings-section" aria-labelledby="project-summary-title">
      <h2 id="project-summary-title" className="project-settings-section-title">
        {t('Project summary')}
      </h2>
      {summary.error !== undefined && !data && (
        <p className="banner banner-error" role="alert">
          {errorMessage(summary.error)}
        </p>
      )}
      {data && (
        <Disclosure
          label={
            data.mode === 'off'
              ? t('Off')
              : t('{mode}: ~{n} tokens', {
                  mode: data.mode === 'half' ? t('Every other task') : t('Every task'),
                  n: formatTokensCompact(data.estimatedTokens),
                })
          }
        >
          <div className="project-summary-body">
            <SettingRow
              label={<span id="project-summary-mode">{t('Give it to tasks')}</span>}
              summary={t('Your notes, open tasks and recent work, gathered without a model.')}
              control={
                <GateRadios<ProjectSummaryMode>
                  name="project-summary-mode"
                  labelledBy="project-summary-mode"
                  options={[
                    { value: 'on', label: t('Every task') },
                    { value: 'half', label: t('Every other task') },
                    { value: 'off', label: t('Off') },
                  ]}
                  value={data.mode}
                  disabled={saving}
                  onChange={(mode) => void save({ mode })}
                />
              }
            />
            <form className="project-summary-form" onSubmit={saveNotes}>
              <label htmlFor="project-summary-notes">{t('Your notes for the agents')}</label>
              <textarea
                id="project-summary-notes"
                className="input"
                rows={4}
                maxLength={PROJECT_NOTES_MAX}
                value={draft ?? data.notes}
                placeholder={t('Decisions, things to avoid, or a correction to the summary')}
                onChange={(e) => setDraft(e.target.value, data.notes)}
              />
              <button
                type="submit"
                className="btn btn-sm"
                disabled={saving || draft === null || draft.trim() === data.notes}
              >
                {saving ? t('Saving…') : t('Save notes')}
              </button>
            </form>
            {data.text ? (
              <pre className="project-summary-text">{data.text}</pre>
            ) : (
              <p className="muted small">{t('Nothing to tell yet. It fills up as tasks are merged.')}</p>
            )}
            <h3 className="project-summary-question">{t('Does it help?')}</h3>
            <Comparison rows={data.comparison} />
          </div>
        </Disclosure>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function Comparison({ rows }: { rows: ProjectSummaryResponse['comparison'] }) {
  if (rows.length === 0) {
    return (
      <p className="muted small">
        {t(
          'To see whether it saves tokens, choose Every other task. The comparison shows here once tasks have finished.',
        )}
      </p>
    );
  }
  return (
    <div className="project-summary-scroll">
      <table className="project-summary-comparison">
        <thead>
          <tr>
            <th scope="col">{t('Average per run')}</th>
            <th scope="col">{t('With the summary')}</th>
            <th scope="col">{t('Without it')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.agent}>
              <th scope="row">{formatAgentDisplayName(row.agent)}</th>
              <td>{averagesText(row.with)}</td>
              <td>{averagesText(row.without)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        {t(
          'Tokens include the ones read from the cache, and count only runs whose agent logged them. Tasks differ in size, so wait for about 20 runs on each side.',
        )}
      </p>
    </div>
  );
}

function averagesText(side: ProjectSummaryAverages): string {
  if (side.runs === 0) return t('No runs yet');
  const values = { runs: side.runs, tools: side.toolCalls };
  return side.tokens === null
    ? t('{tools} tool calls, tokens not logged (runs: {runs})', values)
    : t('{tokens} tokens, {tools} tool calls (runs: {runs})', {
        ...values,
        tokens: formatTokensCompact(side.tokens),
      });
}

import { PR_FEEDBACK_ROUNDS, type PrFeedbackSettings, type Project } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';
import { SwitchRow } from '../settings/fields';

/** Whether finished work becomes a pull request, and whether its feedback goes to the agent, by itself. */
export function PrFeedbackSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/pr-feedback`;
  const settings = useApi<PrFeedbackSettings>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data } = settings;

  const save = async (change: Partial<PrFeedbackSettings>) => {
    setSaving(true);
    setError(undefined);
    try {
      settings.setData(await api<PrFeedbackSettings>(url, 'PUT', change));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  const loadError = settings.error !== undefined && !data ? errorMessage(settings.error) : undefined;
  return (
    <section className="project-settings-section" aria-label={t('Pull requests')}>
      {data && (
        <Disclosure
          label={
            data.open
              ? t('Pull requests: opened for finished work')
              : data.automatic
                ? t('Pull requests: feedback is sent automatically')
                : t('Pull requests')
          }
        >
          <SwitchRow
            label={t('Open a pull request for finished work')}
            summary={t(
              'When the checks pass, Emberline pushes the branch and opens a pull request. Nothing is merged here.',
            )}
            details={t(
              'Also for tasks you start yourself. The task stays in Review and is done once the pull request is merged on the Git server, which Emberline looks at every 5 minutes. This takes the place of Merge when checks pass. A repository and an account for it have to be connected.',
            )}
            checked={data.open}
            onChange={(open) => void save({ open })}
          />
          <SettingRow
            htmlFor="pr-feedback"
            label={t('Send the feedback to the agent')}
            summary={t(
              'Failed checks and review comments on a pull request that was created from a run here, on GitHub, GitLab, Gitea, Forgejo or Azure DevOps.',
            )}
            control={
              <Select
                id="pr-feedback"
                className="input"
                value={data.automatic ? 'automatic' : 'ask'}
                disabled={saving}
                onChange={(chosen) => void save({ automatic: chosen === 'automatic' })}
              >
                <option value="ask">{t('When I press Send')}</option>
                <option value="automatic">{t('Automatically')}</option>
              </Select>
            }
          />
          <div className="muted small">
            <p>
              {t(
                'Automatically: Emberline asks the Git server every 5 minutes, sends what is new once all checks have ended, and pushes the fix to the pull request. It stops after {n} rounds in a row and tells you.',
                { n: PR_FEEDBACK_ROUNDS },
              )}
            </p>
            <p>
              {t(
                'Only comments from people who may write to the repository are sent, and the agent gets them as information. The conversation below a pull request is not read, only its reviews; GitLab does not tell the two apart, so there all open comments count.',
              )}
            </p>
            <p>
              {t(
                'Checks that a comment or a review can start are left out. A check of another service is sent by name only.',
              )}
            </p>
          </div>
        </Disclosure>
      )}
      {(loadError ?? error) && (
        <p className="form-error" role="alert">
          {loadError ?? error}
        </p>
      )}
    </section>
  );
}

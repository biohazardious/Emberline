import type { Project, TokenLimitSettings } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';

const MILLION = 1_000_000;
const CHOICES = [1, 2, 5, 10, 20, 50, 100].map((n) => n * MILLION);

function choiceLabel(tokens: number): string {
  const n = tokens / MILLION;
  return n === 1 ? t('1 million tokens') : t('{n} million tokens', { n });
}

/** After how many tokens a task of the project pauses and asks. */
export function TokenLimitSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/token-limit`;
  const limit = useApi<TokenLimitSettings>(url, 60_000);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { data } = limit;

  const save = async (tokens: number | null) => {
    setSaving(true);
    setError(undefined);
    try {
      limit.setData(await api<TokenLimitSettings>(url, 'PUT', { tokens }));
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
    }
    setSaving(false);
  };

  const loadError = limit.error !== undefined && !data ? errorMessage(limit.error) : undefined;
  const current = data?.tokens ?? null;
  // One set over the API need not be among the choices.
  const choices =
    current === null || CHOICES.includes(current) ? CHOICES : [...CHOICES, current].sort((a, b) => a - b);

  return (
    <section className="project-settings-section" aria-label={t('Token limit')}>
      {data && (
        <Disclosure
          label={
            current === null ? t('Token limit') : t('Token limit: {tokens}', { tokens: choiceLabel(current) })
          }
        >
          <SettingRow
            htmlFor="token-limit"
            label={t('Pause a task after')}
            summary={t('Then it asks whether to go on. Its files stay, and the same run continues.')}
            control={
              <Select
                id="token-limit"
                className="input"
                value={current ?? ''}
                disabled={saving}
                onChange={(chosen) => void save(chosen ? Number(chosen) : null)}
              >
                <option value="">{t('No limit')}</option>
                {choices.map((tokens) => (
                  <option key={tokens} value={tokens}>
                    {choiceLabel(tokens)}
                  </option>
                ))}
              </Select>
            }
          />
          <div className="muted small">
            <p>
              {t('All runs of the task count, with the tokens read from the cache, as its Usage shows them.')}
            </p>
            <p>
              {t(
                'Claude Code, Codex and OpenCode are counted after every step. They pause between two steps, before one that would pass the limit, so no command is cut off. Only a step much larger than the last one still goes over it, or several subagents at once.',
              )}
            </p>
            <p>
              {t(
                'Antigravity is counted only when it has finished, so the limit stops what comes after that.',
              )}
            </p>
            <p>
              {t(
                'Copilot, Aider, and Codex on your own model server have no token counts. The limit does not stop them.',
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

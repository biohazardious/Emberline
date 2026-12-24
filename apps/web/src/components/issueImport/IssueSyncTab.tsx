import type { IssueSyncResponse, IssueSyncStatus } from '@emberline/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api';
import { describeSyncNow, parseTrustedAuthors, syncSettingsProblem } from '../../issueImport';
import { timeAgo } from '../../time';
import { HelpHint } from '../ui/HelpHint';
import { Select } from '../ui/Select';
import { dateLocale, t, tServer } from '../../i18n';

export function IssueSyncTab({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const url = `/api/projects/${projectId}/issue-sync`;
  const query = useQuery({
    queryKey: ['issue-sync', projectId],
    queryFn: () => api<IssueSyncResponse>(url),
    retry: false,
  });
  const [form, setForm] = useState<{
    enabled: boolean;
    label: string;
    status: 'backlog' | 'ready';
    trusted: string;
    closeOnDone: boolean;
    commentOnProgress: boolean;
  }>();
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    const s = query.data;
    if (s && !form) {
      setForm({
        enabled: s.enabled,
        label: s.label,
        status: s.status,
        trusted: s.trustedAuthors.join('\n'),
        closeOnDone: s.closeOnDone,
        commentOnProgress: s.commentOnProgress,
      });
    }
  }, [query.data, form]);

  const save = useMutation({
    mutationFn: (f: NonNullable<typeof form>) =>
      api<IssueSyncResponse>(url, 'PATCH', {
        enabled: f.enabled,
        label: f.label.trim(),
        status: f.status,
        closeOnDone: f.closeOnDone,
        commentOnProgress: f.commentOnProgress,
        trustedAuthors: parseTrustedAuthors(f.trusted),
      }),
    onSuccess: (res) => {
      client.setQueryData(['issue-sync', projectId], res);
      setNotice(t('Saved.'));
    },
  });
  const syncNow = useMutation({
    mutationFn: () => api<IssueSyncStatus>(`${url}/run`, 'POST'),
    onSuccess: (status) => {
      client.setQueryData<IssueSyncResponse>(['issue-sync', projectId], (old) =>
        old ? { ...old, syncStatus: status } : old,
      );
      const result = describeSyncNow(status);
      setNotice(result.error ? undefined : result.text);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ['issue-sync', projectId] }),
  });

  if (query.error) {
    return (
      <div className="banner banner-error" role="alert">
        {errorMessage(query.error)}
      </div>
    );
  }
  if (!form || !query.data) {
    return (
      <div className="empty" aria-busy="true">
        {t('Loading sync settings…')}
      </div>
    );
  }
  const problem = syncSettingsProblem(form);
  const st = query.data.syncStatus;
  const set = (patch: Partial<typeof form>) => {
    setNotice(undefined);
    setForm({ ...form, ...patch });
  };

  return (
    <form
      className="issue-tab issue-sync"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) save.mutate(form);
      }}
    >
      <div className="issue-sync-help-row">
        <p className="muted issue-sync-help-text">{t('Syncs labelled issues every 10 minutes.')}</p>
        <HelpHint topic={t('issue sync')}>
          {t(
            'Checks up to 200 recently updated labelled issues (or 100 on Gitea). Use the Import tab for older issues.',
          )}
        </HelpHint>
      </div>
      <label className="issue-check">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span>{t('Sync labelled issues automatically')}</span>
      </label>
      <label className="field">
        <span className="drawer-label">{t('Label')}</span>
        <input
          className="input"
          value={form.label}
          maxLength={100}
          onChange={(e) => set({ label: e.target.value })}
        />
      </label>
      <label className="field">
        <span className="drawer-label">{t('Target column')}</span>
        <Select
          className="input"
          value={form.status}
          onChange={(chosen) => set({ status: chosen as 'backlog' | 'ready' })}
        >
          <option value="backlog">{t('Backlog')}</option>
          <option value="ready">{t('Ready')}</option>
        </Select>
        <span className="muted small">{t('Untrusted authors always land in Backlog.')}</span>
      </label>
      <label className="field">
        <span className="drawer-label">{t('Trusted authors')}</span>
        <textarea
          className="input"
          rows={3}
          placeholder={t('One username per line or comma-separated')}
          value={form.trusted}
          onChange={(e) => set({ trusted: e.target.value })}
        />
      </label>
      <label className="issue-check">
        <input
          type="checkbox"
          checked={form.closeOnDone}
          onChange={(e) => set({ closeOnDone: e.target.checked })}
        />
        <span>{t('Close issue when ticket is Done')}</span>
      </label>
      <label className="issue-check">
        <input
          type="checkbox"
          checked={form.commentOnProgress}
          onChange={(e) => set({ commentOnProgress: e.target.checked })}
        />
        <span>{t('Comment on issue when work merges')}</span>
      </label>

      <dl className="issue-status">
        <dt>{t('Last sync')}</dt>
        <dd>{st.lastSyncAt ? timeAgo(st.lastSyncAt) : t('not since restart')}</dd>
        {st.pausedUntil && (
          <>
            <dt>{t('Paused until')}</dt>
            <dd>
              {t('{toLocaleTimeString} (rate limit)', {
                toLocaleTimeString: new Date(st.pausedUntil).toLocaleTimeString(dateLocale),
              })}
            </dd>
          </>
        )}
      </dl>
      {st.lastError && (
        <div className="banner banner-error" role="alert">
          {t('Last sync failed: {lastError}', { lastError: tServer(st.lastError) })}
        </div>
      )}
      {problem && (
        <p className="form-error" role="alert">
          {problem}
        </p>
      )}
      {save.error && (
        <div className="banner banner-error" role="alert">
          {errorMessage(save.error)}
        </div>
      )}
      {syncNow.error && (
        <div className="banner banner-error" role="alert">
          {errorMessage(syncNow.error)}
        </div>
      )}
      {notice && (
        <p className="small" role="status">
          {notice}
        </p>
      )}
      <footer className="drawer-foot">
        <button
          type="button"
          className="btn btn-sm"
          disabled={syncNow.isPending || !query.data.enabled}
          onClick={() => {
            setNotice(undefined);
            syncNow.mutate();
          }}
        >
          {syncNow.isPending ? t('Syncing…') : t('Sync now')}
        </button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={save.isPending || !!problem}>
          {save.isPending ? t('Saving…') : t('Save')}
        </button>
      </footer>
    </form>
  );
}

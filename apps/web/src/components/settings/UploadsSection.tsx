import type { Upload, UploadsResponse } from '@emberline/protocol';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import { openAssistantChat } from '../../assistantChat';
import { formatBytes } from '../../buildOutputs';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { taskPath } from '../../projectPaths';
import { FileLink, useFileViewer } from '../assistant/FileChips';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { useAct } from './notifications/useAct';
import './settings-sections.css';

const PAGE = 50;
const OLD_DAYS = 30;

const when = (iso: string) => new Date(iso).toLocaleDateString(dateLocale, { dateStyle: 'medium' });
const sizeOf = (uploads: readonly Upload[]) => formatBytes(uploads.reduce((sum, x) => sum + x.sizeBytes, 0));

/** Where a file came from, as a way back there. */
function Origin({ upload, chats }: { upload: Upload; chats: boolean }) {
  const { from, project } = upload;
  if (from.kind === 'chat') {
    const chat = t("Assistant's chat");
    return chats ? (
      <button type="button" className="link-btn" onClick={() => openAssistantChat(project?.id ?? null)}>
        {chat}
      </button>
    ) : (
      <>{chat}</>
    );
  }
  if (from.tickets.length === 0) return <>{t('A task that does not exist any more')}</>;
  return from.tickets.map((ticket, i) => (
    <span key={ticket.id}>
      {i > 0 && ', '}
      <Link href={taskPath(ticket.projectId, ticket.id)} title={ticket.title}>
        {ticket.key}
      </Link>
    </span>
  ));
}

/** What a person should know before a file goes. */
function question({ name, neededBy, proposed }: Upload): string {
  return [
    ...(neededBy.length > 0
      ? [t('{tasks} is not finished and still needs this file.', { tasks: neededBy.join(', ') })]
      : []),
    ...(proposed
      ? [t('Work that the assistant proposed, and that you have not started yet, needs this file.')]
      : []),
    t('Delete {name}? It cannot be brought back.', { name }),
  ].join('\n\n');
}

/** Every file a person gave Emberline: in the assistant's chats, and with tasks. */
export function UploadsSection() {
  const query = useApi<UploadsResponse>('/api/uploads', 30_000);
  const { act, busy, message } = useAct();
  const { open, viewer } = useFileViewer();
  const [shown, setShown] = useState(PAGE);
  const { data } = query;
  if (!data)
    return query.error ? (
      <ViewErrorBanner label={t('Could not load the uploads')} error={query.error} onRetry={query.refresh} />
    ) : (
      <ViewLoadingState label={t('Loading the uploads…')} />
    );

  const { uploads, chats } = data;
  const before = Date.now() - OLD_DAYS * 24 * 60 * 60_000;
  const old = uploads.filter(
    (x) => Date.parse(x.createdAt) < before && x.neededBy.length === 0 && !x.proposed,
  );
  const remove = (files: readonly Upload[], ask: string, said: string) => {
    if (!window.confirm(ask)) return;
    void act(async () => {
      try {
        for (const { url } of files) await api(url, 'DELETE');
      } finally {
        await query.refresh();
      }
      return said;
    });
  };

  return (
    <SettingsGroup
      title={t('Uploads')}
      help={t(
        'The files you gave the assistant and your tasks. Deleting one here leaves what agents already copied into a project.',
      )}
    >
      {uploads.length === 0 ? (
        <p className="muted small upload-none">{t('There are no uploads yet.')}</p>
      ) : (
        <SettingRow
          label={uploads.length === 1 ? t('1 file') : t('{count} files', { count: uploads.length })}
          summary={sizeOf(uploads)}
          control={
            old.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  remove(
                    old,
                    t(
                      'Delete {count} files ({size}) that are older than {days} days and that no unfinished task needs? They cannot be brought back.',
                      { count: old.length, size: sizeOf(old), days: OLD_DAYS },
                    ),
                    t('Old files deleted.'),
                  )
                }
              >
                {t('Delete old files…')}
              </button>
            )
          }
        />
      )}
      {message}
      <ul className="uploads">
        {uploads.slice(0, shown).map((upload) => {
          const small = upload.picture ? `${upload.url}?view` : undefined;
          return (
            <li key={upload.url} className="upload">
              <FileLink file={{ ...upload, small }} open={open}>
                {small ? (
                  <img src={small} alt="" loading="lazy" />
                ) : (
                  <FileText className="icon" aria-hidden />
                )}
                <span className="upload-name">{upload.name}</span>
              </FileLink>
              <p className="muted small">
                {formatBytes(upload.sizeBytes)} · {when(upload.createdAt)} ·{' '}
                {upload.project?.name ?? t('All projects')} · <Origin upload={upload} chats={chats} />
              </p>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={t('Delete {name}', { name: upload.name })}
                disabled={busy}
                onClick={() => remove([upload], question(upload), t('File deleted.'))}
              >
                {t('Delete')}
              </button>
            </li>
          );
        })}
      </ul>
      {uploads.length > shown && (
        <button type="button" className="btn btn-sm" onClick={() => setShown(shown + PAGE)}>
          {t('Show more')}
        </button>
      )}
      {viewer}
    </SettingsGroup>
  );
}

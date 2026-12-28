import type {
  DeleteUploadsResponse,
  Upload,
  UploadDownloadResponse,
  UploadsResponse,
} from '@emberline/protocol';
import { chatOf } from '@emberline/protocol';
import { Check, Download, FileText, ListChecks, Trash2 } from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import { openAssistantChat } from '../../assistantChat';
import { formatBytes } from '../../buildOutputs';
import { rangeBetween } from '../../fileSelection';
import { useApi } from '../../hooks/useApi';
import { useLongPress } from '../../hooks/useLongPress';
import { dateLocale, t } from '../../i18n';
import { taskPath } from '../../projectPaths';
import {
  isFilteringUploads,
  isNeeded,
  matchingUploads,
  NO_UPLOAD_FILTER,
  type UploadChoice,
  uploadFilterFields,
} from '../../uploadFilter';
import { FileLink, useFileViewer } from '../assistant/FileChips';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { FilterFields } from '../FilterFields';
import { SelectAction, SelectBar } from '../ui/SelectBar';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { useAct } from './notifications/useAct';
import { sizeOf, UploadDeleteDialog } from './UploadDeleteDialog';
import './settings-sections.css';

const PAGE = 50;
const OLD_DAYS = 30;

const when = (iso: string) => new Date(iso).toLocaleDateString(dateLocale, { dateStyle: 'medium' });
const countOf = (count: number) => (count === 1 ? t('1 file') : t('{count} files', { count }));

/** Where a file came from, as a way back there; only the words while files are picked. */
function Origin({ upload, chats, picking }: { upload: Upload; chats: boolean; picking: boolean }) {
  const { from, project, group } = upload;
  if (from.kind === 'chat') {
    const chat = t("Assistant's chat");
    return chats && !picking ? (
      <button
        type="button"
        className="link-btn"
        onClick={() => openAssistantChat(chatOf({ projectId: project?.id ?? null, groupId: group?.id }))}
      >
        {chat}
      </button>
    ) : (
      <>{chat}</>
    );
  }
  if (from.tickets.length === 0) return <>{t('A task that does not exist any more')}</>;
  if (picking) return <>{from.tickets.map((ticket) => ticket.key).join(', ')}</>;
  return from.tickets.map((ticket, i) => (
    <span key={ticket.id}>
      {i > 0 && ', '}
      <Link href={taskPath(ticket.projectId, ticket.id)} title={ticket.title}>
        {ticket.key}
      </Link>
    </span>
  ));
}

/** Every file a person gave Emberline: in the assistant's chats, and with tasks. */
export function UploadsSection() {
  const query = useApi<UploadsResponse>('/api/uploads', 30_000);
  const { act, busy, message } = useAct();
  const { open, viewer } = useFileViewer();
  const [filter, setFilter] = useState(NO_UPLOAD_FILTER);
  const [shown, setShown] = useState(PAGE);
  /** The addresses of the picked files; null while none are being picked, and a press opens one. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  /** The file picked last: Shift picks from here. */
  const anchor = useRef<string | null>(null);
  const [deleting, setDeleting] = useState<{ files: readonly Upload[]; about?: string } | null>(null);
  const picking = picked !== null;
  const onHold = useLongPress(picking);

  const stopPicking = () => {
    anchor.current = null;
    setPicked(null);
  };
  useEffect(() => {
    if (!picking) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      anchor.current = null;
      setPicked(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [picking]);

  // On a phone the bar is at the bottom of a long list, and what came of it is said at the top.
  const said = useRef<HTMLDivElement>(null);
  const spoke = Boolean(message);
  useEffect(() => {
    if (spoke) said.current?.scrollIntoView?.({ block: 'nearest' });
  }, [spoke]);

  const { data } = query;
  if (!data)
    return query.error ? (
      <ViewErrorBanner label={t('Could not load the uploads')} error={query.error} onRetry={query.refresh} />
    ) : (
      <ViewLoadingState label={t('Loading the uploads…')} />
    );

  const { uploads, chats } = data;
  const filtering = isFilteringUploads(filter);
  const matching = matchingUploads(uploads, filter);
  const rows = matching.slice(0, shown);
  const before = Date.now() - OLD_DAYS * 24 * 60 * 60_000;
  const old = uploads.filter((x) => Date.parse(x.createdAt) < before && !isNeeded(x));
  // A picked file stays picked while a search looks for the next one. One that is gone does not.
  const chosen = uploads.filter((x) => picked?.has(x.url));
  const hidden = chosen.filter((x) => !matching.includes(x)).length;

  const changeFilter = (next: typeof filter) => {
    setFilter(next);
    setShown(PAGE);
  };
  const pick = (url: string, range: boolean) => {
    const next = new Set(picked);
    if (range) {
      const urls = rows.map((x) => x.url);
      for (const each of rangeBetween(urls, anchor.current, url)) next.add(each);
    } else if (!next.delete(url)) next.add(url);
    anchor.current = url;
    setPicked(next);
  };
  /** While files are picked the whole row takes the press, and with Ctrl or Shift the file always does. */
  const press = (e: MouseEvent<HTMLElement>, url: string) => {
    const withKey = e.ctrlKey || e.metaKey || e.shiftKey;
    const onFile = e.currentTarget.firstElementChild?.contains(e.target as Node);
    if (!picking && !(withKey && onFile)) return;
    e.preventDefault();
    e.stopPropagation();
    pick(url, e.shiftKey);
  };

  const download = (files: readonly Upload[]) =>
    act(async () => {
      if (files.length === 1) {
        // Unlike an address to go to, a link never takes the page away when the file is gone.
        const link = document.createElement('a');
        link.href = files[0]!.url;
        link.download = files[0]!.name;
        link.click();
        return null;
      }
      const { url, missing } = await api<UploadDownloadResponse>('/api/uploads/download-link', 'POST', {
        urls: files.map((x) => x.url),
      });
      window.location.assign(url);
      return missing > 0
        ? t('Files that do not exist any more, and are not in the download: {count}', { count: missing })
        : null;
    });
  const remove = (files: readonly Upload[]) => {
    setDeleting(null);
    void act(async () => {
      try {
        const { deleted, failed } = await api<DeleteUploadsResponse>('/api/uploads/delete', 'POST', {
          urls: files.map((x) => x.url),
        });
        if (failed.length > 0)
          throw new Error(t('These files could not be deleted: {files}', { files: failed.join(', ') }));
        stopPicking();
        return deleted === 1 ? t('File deleted.') : t('{count} files deleted.', { count: deleted });
      } finally {
        await query.refresh();
      }
    });
  };

  const row = (upload: Upload): ReactNode => {
    const small = upload.picture ? `${upload.url}?view` : undefined;
    const isPicked = picked?.has(upload.url) ?? false;
    const file = (
      <>
        {small ? <img src={small} alt="" loading="lazy" /> : <FileText className="icon" aria-hidden />}
        <span className="upload-name">{upload.name}</span>
      </>
    );
    return (
      <li
        key={upload.url}
        className="upload"
        data-picked={isPicked || undefined}
        onClickCapture={(e) => press(e, upload.url)}
        {...onHold(() => pick(upload.url, false))}
      >
        {picking ? (
          <button type="button" aria-pressed={isPicked}>
            <span className="upload-check" aria-hidden>
              {isPicked && <Check />}
            </span>
            {file}
          </button>
        ) : (
          <FileLink file={{ ...upload, small }} open={open}>
            {file}
          </FileLink>
        )}
        <p className="muted small">
          {formatBytes(upload.sizeBytes)} · {when(upload.createdAt)} ·{' '}
          {upload.project?.name ?? upload.group?.name ?? t('All projects')} ·{' '}
          <Origin upload={upload} chats={chats} picking={picking} />
        </p>
        {!picking && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label={t('Delete {name}', { name: upload.name })}
            disabled={busy}
            onClick={() => setDeleting({ files: [upload] })}
          >
            {t('Delete')}
          </button>
        )}
      </li>
    );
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
        <>
          <SettingRow
            label={
              filtering
                ? t('{shown} of {total} files', { shown: matching.length, total: uploads.length })
                : countOf(uploads.length)
            }
            summary={sizeOf(matching)}
            control={
              <div className="upload-actions">
                {!picking && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || matching.length === 0}
                    onClick={() => setPicked(new Set())}
                  >
                    <ListChecks className="icon" aria-hidden /> {t('Select files')}
                  </button>
                )}
                {!picking && old.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() =>
                      setDeleting({
                        files: old,
                        about: t('Older than {days} days, and no unfinished task needs them.', {
                          days: OLD_DAYS,
                        }),
                      })
                    }
                  >
                    {t('Delete old files…')}
                  </button>
                )}
              </div>
            }
          />
          <div className="upload-filter">
            <FilterFields<UploadChoice>
              id="upload-search"
              searchLabel={t('Search uploads')}
              placeholder={t('Name, project or task')}
              fields={uploadFilterFields(uploads, filter)}
              filter={filter}
              onChange={changeFilter}
            />
          </div>
        </>
      )}
      <div ref={said}>{message}</div>
      <div className="upload-list">
        {picking && uploads.length > 0 && (
          <SelectBar
            count={chosen.length}
            note={
              <span className="muted">
                {chosen.length > 0 && ` · ${sizeOf(chosen)}`}
                {hidden > 0 && ` · ${t('{count} not in this list', { count: hidden })}`}
              </span>
            }
            onSelectAll={() => setPicked(new Set([...picked, ...matching.map((x) => x.url)]))}
            onDone={stopPicking}
          >
            <SelectAction
              label={t('Download')}
              icon={<Download className="icon" aria-hidden />}
              disabled={busy || chosen.length === 0}
              onClick={() => void download(chosen)}
            />
            <SelectAction
              label={t('Delete')}
              icon={<Trash2 className="icon" aria-hidden />}
              disabled={busy || chosen.length === 0}
              onClick={() => setDeleting({ files: chosen })}
            />
          </SelectBar>
        )}
        <ul className="uploads">{rows.map(row)}</ul>
        {uploads.length > 0 && matching.length === 0 && (
          <div className="empty">
            <p>{t('No files match the filter.')}</p>
            <button type="button" className="btn btn-sm" onClick={() => changeFilter(NO_UPLOAD_FILTER)}>
              {t('Clear filter')}
            </button>
          </div>
        )}
        {matching.length > shown && (
          <button type="button" className="btn btn-sm" onClick={() => setShown(shown + PAGE)}>
            {t('Show more')}
          </button>
        )}
      </div>
      {viewer}
      {deleting && <UploadDeleteDialog {...deleting} onDelete={remove} onClose={() => setDeleting(null)} />}
    </SettingsGroup>
  );
}

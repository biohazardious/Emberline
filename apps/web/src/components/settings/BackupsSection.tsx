import type {
  Backup,
  BackupDownloadResponse,
  BackupKind,
  BackupsResponse,
  UpdateBackupScheduleBody,
} from '@emberline/protocol';
import { MAX_KEPT_BACKUPS } from '@emberline/protocol';
import { useId, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { formatBytes } from '../../buildOutputs';
import { weekdays } from '../../scheduleTimes';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t, tServer } from '../../i18n';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { MoreMenu } from '../ui/MoreMenu';
import { SettingRow } from '../ui/SettingRow';
import { RestoreDialog } from './backups/RestoreDialog';
import { SecondPlaceGroup } from './backups/SecondPlaceGroup';
import { SecretsKeyRow } from './backups/SecretsKeyRow';
import { NumberRow, SettingsGroup, TypedForm, useTypedFields } from './fields';
import { Select } from '../ui/Select';
import { useAct } from './notifications/useAct';

const KINDS: Record<BackupKind, string> = {
  manual: t('Made by you'),
  scheduled: t('Scheduled'),
  before_restore: t('Before a restore'),
  before_update: t('Before an update'),
  uploaded: t('Uploaded'),
};

const when = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short', timeZone });

const backupPath = (backup: Backup) => `/api/backups/${encodeURIComponent(backup.name)}`;

function ScheduleGroup({
  data,
  save,
  error,
}: {
  data: BackupsResponse;
  error: string | null;
  save: (patch: UpdateBackupScheduleBody) => Promise<boolean>;
}) {
  const id = useId();
  const { schedule, nextAt, timeZone, lastError } = data;
  const fields = useTypedFields(
    'settings/backups/schedule',
    { time: schedule.time, keep: String(schedule.keep) },
    ({ time, keep }) => save({ ...(time && { time }), ...(keep && { keep: Number(keep) }) }),
  );
  return (
    <TypedForm fields={fields} error={error}>
      <SettingsGroup title={t('Schedule')}>
        <SettingRow
          className="backup-schedule-row"
          label={t('Back up automatically')}
          htmlFor={id}
          summary={
            nextAt
              ? t('Next: {time} ({timeZone}).', { time: when(nextAt, timeZone), timeZone })
              : t('Emberline makes no backups by itself.')
          }
          control={
            <div className="backup-schedule">
              <Select
                id={id}
                className="input"
                value={schedule.every}
                onChange={(chosen) => void save({ every: chosen as typeof schedule.every })}
              >
                <option value="off">{t('Off')}</option>
                <option value="day">{t('Every day')}</option>
                <option value="week">{t('Every week')}</option>
              </Select>
              {schedule.every === 'week' && (
                <Select
                  className="input"
                  aria-label={t('Day of the backup')}
                  value={schedule.weekday}
                  onChange={(chosen) => void save({ weekday: Number(chosen) })}
                >
                  {weekdays().map((name, day) => (
                    <option key={name} value={day}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}
              {schedule.every !== 'off' && (
                <input
                  type="time"
                  className="input"
                  required
                  aria-label={t('Time of the backup')}
                  {...fields.field('time')}
                />
              )}
            </div>
          }
        />
        {schedule.every !== 'off' && (
          <NumberRow
            label={t('Scheduled backups to keep')}
            summary={t('Older ones are deleted. Backups you make yourself do not count.')}
            field={fields.field('keep')}
            min={1}
            max={MAX_KEPT_BACKUPS}
          />
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {lastError && (
          <p className="banner banner-error" role="alert">
            {t('The scheduled backup of {time} failed: {error}', {
              time: when(lastError.at),
              error: tServer(lastError.message),
            })}
          </p>
        )}
      </SettingsGroup>
    </TypedForm>
  );
}

/** Makes, schedules, downloads and restores copies of Emberline's own database. */
export function BackupsSection() {
  const query = useApi<BackupsResponse>('/api/backups', 30_000);
  const { act, busy, doing, message } = useAct();
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const data = query.data;

  if (!data) {
    return query.error ? (
      <ViewErrorBanner label={t('Could not load the backups')} error={query.error} onRetry={query.refresh} />
    ) : (
      <ViewLoadingState label={t('Loading the backups…')} />
    );
  }

  const save = async (patch: UpdateBackupScheduleBody) => {
    setError(null);
    try {
      query.setData(await api<BackupsResponse>('/api/backups/schedule', 'PATCH', patch));
      saySaved();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };

  const backUp = () =>
    act(async () => {
      query.setData(await api<BackupsResponse>('/api/backups', 'POST'));
      return t('Backup made.');
    }, t('Making a backup…'));

  const upload = (file: File) =>
    act(async () => {
      const url = `/api/backups/upload?name=${encodeURIComponent(file.name)}`;
      query.setData(await api<BackupsResponse>(url, 'POST', file));
      return t('Backup uploaded. It is in the list below, and nothing changes before you restore it.');
    }, t('Uploading the backup…'));

  const download = (backup: Backup) =>
    act(async () => {
      const { url } = await api<BackupDownloadResponse>(`${backupPath(backup)}/download-link`, 'POST');
      window.location.assign(url);
      return null;
    }, t('Preparing the download…'));

  const remove = (backup: Backup) => {
    const time = when(backup.createdAt);
    if (!window.confirm(t('Delete the backup of {time}? It cannot be brought back.', { time }))) return;
    void act(async () => {
      query.setData(await api<BackupsResponse>(backupPath(backup), 'DELETE'));
      return t('Backup deleted.');
    }, t('Deleting the backup…'));
  };

  return (
    <>
      <ScheduleGroup data={data} save={save} error={error} />
      <SecondPlaceGroup second={data.second} onChanged={query.setData} />
      <SettingsGroup
        title={t('Backups')}
        help={t(
          'A backup holds your projects, tasks, runs, reviews and settings. Code and git history are not in it, but can be copied to the second place. Backups are stored beside the live data, so choose a second place for them or download one now and then.',
        )}
      >
        <SettingRow
          label={t('Back up now')}
          summary={t('The newest {count} backups you make are kept.', { count: data.manualKeep })}
          control={
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void backUp()}>
              {t('Back up now')}
            </button>
          }
        />
        <SecretsKeyRow />
        <SettingRow
          label={t('Upload a backup')}
          summary={t(
            'From another Emberline, for example after moving to a new server. Its saved tokens and keys need the secrets key of that Emberline.',
          )}
          control={
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => picker.current?.click()}
              >
                {t('Upload…')}
              </button>
              <input
                ref={picker}
                type="file"
                accept=".db,.bak"
                hidden
                aria-label={t('Backup file')}
                onChange={(e) => {
                  const [file] = e.target.files ?? [];
                  e.target.value = '';
                  if (file) void upload(file);
                }}
              />
            </>
          }
        />
        {/* Always there: a screen reader reads only what comes into a region it knows. */}
        <div role="status" className={doing ? 'backup-message muted small' : 'sr-only'}>
          {doing}
        </div>
        {message && <div className="backup-message">{message}</div>}
        {data.lastRestore && (
          <p className="muted small backup-last-restore">
            {t('Last restored on {time}, from the backup of {backupTime}.', {
              time: when(data.lastRestore.at),
              backupTime: when(data.lastRestore.backupCreatedAt),
            })}
          </p>
        )}
        {data.backups.length === 0 && (
          <p className="muted small backup-none">{t('There are no backups yet.')}</p>
        )}
        {data.backups.map((backup) => {
          const time = when(backup.createdAt);
          return (
            <SettingRow
              key={backup.name}
              label={time}
              summary={`${KINDS[backup.kind]} · ${formatBytes(backup.sizeBytes)}`}
              className="backup-row"
              control={
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={t('Restore the backup of {time}', { time })}
                    disabled={busy}
                    onClick={() => setRestoring(backup)}
                  >
                    {t('Restore…')}
                  </button>
                  <MoreMenu
                    compact
                    ariaLabel={t('More for the backup of {time}', { time })}
                    items={[
                      { label: t('Download'), disabled: busy, onSelect: () => void download(backup) },
                      {
                        label: t('Delete'),
                        danger: true,
                        disabled: busy,
                        onSelect: () => remove(backup),
                      },
                    ]}
                  />
                </>
              }
            />
          );
        })}
      </SettingsGroup>
      {restoring && (
        <RestoreDialog
          backup={restoring}
          time={when(restoring.createdAt)}
          activeRuns={data.activeRuns}
          onClose={() => {
            setRestoring(null);
            void query.refresh();
          }}
        />
      )}
    </>
  );
}

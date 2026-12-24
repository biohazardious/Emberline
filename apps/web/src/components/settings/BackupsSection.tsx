import type {
  Backup,
  BackupDownloadResponse,
  BackupKind,
  BackupsResponse,
  UpdateBackupScheduleBody,
} from '@emberline/protocol';
import { MAX_KEPT_BACKUPS } from '@emberline/protocol';
import { useId, useState } from 'react';
import { api } from '../../api';
import { formatBytes } from '../../buildOutputs';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { MoreMenu } from '../ui/MoreMenu';
import { SettingRow } from '../ui/SettingRow';
import { RestoreDialog } from './backups/RestoreDialog';
import { NumberRow, SettingsGroup, useCommitted } from './fields';
import { Select } from '../ui/Select';
import { useAct } from './notifications/useAct';

const KINDS: Record<BackupKind, string> = {
  manual: t('Made by you'),
  scheduled: t('Scheduled'),
  before_restore: t('Before a restore'),
  before_update: t('Before an update'),
};

/** Sunday first, as the server counts them. */
const weekdays = () =>
  Array.from({ length: 7 }, (_, day) =>
    new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(dateLocale, { weekday: 'long', timeZone: 'UTC' }),
  );

const when = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short', timeZone });

const backupPath = (backup: Backup) => `/api/backups/${encodeURIComponent(backup.name)}`;

function TimeField({ value, onSave }: { value: string; onSave: (time: string) => Promise<boolean> }) {
  const field = useCommitted(value, async (time) => (time ? onSave(time) : false));
  return <input type="time" className="input" aria-label={t('Time of the backup')} {...field} />;
}

function ScheduleGroup({
  data,
  save,
}: {
  data: BackupsResponse;
  save: (patch: UpdateBackupScheduleBody) => Promise<boolean>;
}) {
  const id = useId();
  const { schedule, nextAt, timeZone, lastError } = data;
  return (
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
              <TimeField value={schedule.time} onSave={(time) => save({ time })} />
            )}
          </div>
        }
      />
      {schedule.every !== 'off' && (
        <NumberRow
          label={t('Scheduled backups to keep')}
          summary={t('Older ones are deleted. Backups you make yourself do not count.')}
          value={schedule.keep}
          min={1}
          max={MAX_KEPT_BACKUPS}
          onSave={(keep) => save({ keep })}
        />
      )}
      {lastError && (
        <p className="banner banner-error" role="alert">
          {t('The scheduled backup of {time} failed: {error}', {
            time: when(lastError.at),
            error: lastError.message,
          })}
        </p>
      )}
    </SettingsGroup>
  );
}

/** Makes, schedules, downloads and restores copies of Emberline's own database. */
export function BackupsSection() {
  const query = useApi<BackupsResponse>('/api/backups', 30_000);
  const { act, busy, message } = useAct();
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const data = query.data;

  if (!data) {
    return query.error ? (
      <ViewErrorBanner label={t('Could not load the backups')} error={query.error} onRetry={query.refresh} />
    ) : (
      <ViewLoadingState label={t('Loading the backups…')} />
    );
  }

  const save = async (patch: UpdateBackupScheduleBody) => {
    let saved = false;
    await act(async () => {
      query.setData(await api<BackupsResponse>('/api/backups/schedule', 'PATCH', patch));
      saved = true;
      return null;
    });
    return saved;
  };

  const backUp = () =>
    act(async () => {
      query.setData(await api<BackupsResponse>('/api/backups', 'POST'));
      return t('Backup made.');
    });

  const download = (backup: Backup) =>
    act(async () => {
      const { url } = await api<BackupDownloadResponse>(`${backupPath(backup)}/download-link`, 'POST');
      window.location.assign(url);
      return null;
    });

  const remove = (backup: Backup) => {
    const time = when(backup.createdAt);
    if (!window.confirm(t('Delete the backup of {time}? It cannot be brought back.', { time }))) return;
    void act(async () => {
      query.setData(await api<BackupsResponse>(backupPath(backup), 'DELETE'));
      return t('Backup deleted.');
    });
  };

  return (
    <>
      <ScheduleGroup data={data} save={save} />
      <SettingsGroup
        title={t('Backups')}
        help={t(
          'A backup holds your projects, tasks, runs, reviews and settings. Code and git history are not in it. Backups are stored beside the live data, so download one now and then.',
        )}
      >
        <SettingRow
          label={t('Back up now')}
          summary={t('The newest {count} backups you make are kept.', { count: data.manualKeep })}
          details={t(
            'Saved tokens and keys are encrypted in a backup. Restoring them needs the same secrets key, which is not in the backup: keep a copy of /data/secrets.key somewhere else.',
          )}
          detailsLabel={t('Secrets key')}
          control={
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void backUp()}>
              {busy ? t('One moment…') : t('Back up now')}
            </button>
          }
        />
        {message}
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

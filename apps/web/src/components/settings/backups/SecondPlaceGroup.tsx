import type { BackupPlace, BackupSecondPlace, BackupsResponse } from '@emberline/protocol';
import { type FormEvent, useId } from 'react';
import { api } from '../../../api';
import { dateLocale, t, tServer } from '../../../i18n';
import { useKeptForm } from '../../../keptDrafts';
import { Select } from '../../ui/Select';
import { SettingRow } from '../../ui/SettingRow';
import { SettingsGroup } from '../fields';
import { useAct } from '../notifications/useAct';

const when = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' });

const whereOf = (place: BackupPlace, servers: BackupSecondPlace['servers']) =>
  place.kind === 'folder'
    ? place.path
    : `${servers.find((s) => s.id === place.serverId)?.name ?? t('a removed server')}: ${place.folder}`;

/** What the select holds: nothing, a folder, or a server by its id. */
const choiceOf = (place: BackupPlace | null) =>
  !place ? 'off' : place.kind === 'folder' ? 'folder' : place.serverId;

/** Copies of every backup somewhere else, for the day the disk breaks. */
export function SecondPlaceGroup({
  second,
  onChanged,
}: {
  second: BackupSecondPlace;
  onChanged: (data: BackupsResponse) => void;
}) {
  const id = useId();
  const { place, servers } = second;
  const { act, busy, message } = useAct();
  const form = useKeptForm('settings/backups/second-place', {
    choice: choiceOf(place),
    folder: !place ? '' : place.kind === 'folder' ? place.path : place.folder,
  });
  const { choice, folder } = form.values;
  const now =
    choice === choiceOf(place) &&
    folder === (!place ? '' : place.kind === 'folder' ? place.path : place.folder);

  const save = (next: BackupPlace | null) =>
    act(async () => {
      onChanged(await api<BackupsResponse>('/api/backups/second-place', 'PUT', { place: next }));
      form.forget();
      return next
        ? t('The place works. The backups you have are copied there now.')
        : t('Backups are no longer copied. The copies that are there stay.');
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(
      choice === 'folder' ? { kind: 'folder', path: folder } : { kind: 'server', serverId: choice, folder },
    );
  };

  return (
    <SettingsGroup
      title={t('Second place')}
      help={t(
        'A broken disk takes the backups beside the live data with it. Copies in a second place are still there.',
      )}
    >
      <form onSubmit={submit}>
        <SettingRow
          className="backup-schedule-row"
          label={t('Copy every backup to')}
          htmlFor={id}
          summary={
            !place
              ? t('Backups are only on this server.')
              : second.copying
                ? t('Copying to {place}…', { place: whereOf(place, servers) })
                : second.lastAt
                  ? t('Last copied on {time}. Copies there: {count}.', {
                      time: when(second.lastAt),
                      count: second.copies,
                    })
                  : t('Nothing has been copied yet.')
          }
          details={t(
            'As many are kept there as here, and Emberline deletes only copies it made itself. A network folder has to be added to the core container as a volume first. Whoever can read that place can read your projects and tasks; saved tokens and keys stay encrypted.',
          )}
          detailsLabel={t('About the second place')}
          control={
            <div className="backup-schedule">
              <Select
                id={id}
                className="input"
                value={choice}
                onChange={(chosen) => {
                  if (chosen === 'off' && place) void save(null);
                  form.set({ choice: chosen, folder: '' });
                }}
              >
                <option value="off">{t('Nowhere else')}</option>
                <option value="folder">{t('A folder')}</option>
                {servers.map((server) => (
                  <option key={server.id} value={server.id}>
                    {server.name}
                  </option>
                ))}
              </Select>
              {choice !== 'off' && (
                <input
                  type="text"
                  className="input mono"
                  required
                  spellCheck={false}
                  autoCapitalize="none"
                  aria-label={t('Folder for the copies')}
                  placeholder={choice === 'folder' ? '/backups' : '~/emberline-backups'}
                  value={folder}
                  onChange={(e) => form.set({ folder: e.target.value })}
                />
              )}
              {choice !== 'off' && !now && (
                <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
                  {busy ? t('Trying…') : t('Try and save')}
                </button>
              )}
            </div>
          }
        />
      </form>
      {message}
      {second.lastError && (
        <p className="banner banner-error" role="alert">
          {t('The copy of {time} failed: {error}', {
            time: when(second.lastError.at),
            error: tServer(second.lastError.message),
          })}
        </p>
      )}
    </SettingsGroup>
  );
}

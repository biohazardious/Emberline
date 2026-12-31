import type { BackupPlace, BackupSecondPlace, BackupsResponse } from '@emberline/protocol';
import { type FormEvent, useId } from 'react';
import { api } from '../../../api';
import { dateLocale, t, tServer } from '../../../i18n';
import { useKeptForm } from '../../../keptDrafts';
import { Select } from '../../ui/Select';
import { SettingRow } from '../../ui/SettingRow';
import { SettingsGroup, SwitchRow } from '../fields';
import { useAct } from '../notifications/useAct';
import { CodeCopies } from './CodeCopies';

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
  const saveCode = (code: boolean) =>
    act(async () => {
      onChanged(await api<BackupsResponse>('/api/backups/second-place', 'PUT', { place, code }));
      return code
        ? t('The code of your projects is copied there now.')
        : t('The code is no longer copied. The copies that are there stay.');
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
            'As many are kept there as here, and Emberline deletes only copies it made itself. A network folder has to be added to the core container as a volume first. Whoever can read that place can read your projects, their code and your tasks; saved tokens and keys stay encrypted.',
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
      {place && (
        <SwitchRow
          label={t('Copy the code too')}
          summary={
            second.code
              ? t('Every project with its Git history. Copied so far: {count}.', { count: second.codeCopies })
              : t('Only the backups are copied, without the code of your projects.')
          }
          details={t(
            'One file per project, renewed when a branch or a tag changed. git clone opens it. Changes without a commit are not in it, and the copy of a deleted project stays.',
          )}
          checked={second.code}
          onChange={(code) => void saveCode(code)}
        />
      )}
      {place && <CodeCopies key={JSON.stringify(place)} />}
      {second.onlyHere.length > 0 && (
        <p className="muted small backup-only-here">
          {t(
            'The Git history of these projects is only on this server: {names}. Connect a repository to them, or copy the code to a second place.',
            { names: second.onlyHere.join(', ') },
          )}
        </p>
      )}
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

import { type CrossProjectWait, GROUP_NAME_MAX, type Project, type ProjectGroup } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { groupOf } from '../../hooks/useProjectGroups';
import { t } from '../../i18n';
import { Modal } from '../ui/Modal';
import { WaitsNotice, waitsOf } from './WaitsNotice';
import './groups.css';

type Ask = 'save' | 'delete';

/** Makes a group, or changes its name and which projects are in it. */
export function GroupDialog({
  group,
  groups,
  projects,
  onSaved,
  onDeleted,
  onClose,
}: {
  /** The group to change; none makes a new one. */
  group?: ProjectGroup;
  groups: readonly ProjectGroup[];
  projects: readonly Project[];
  onSaved: (group: ProjectGroup) => void | Promise<void>;
  onDeleted?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [picked, setPicked] = useState(() => new Set(group?.projects.map((p) => p.projectId)));
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<Ask>();
  const [error, setError] = useState<string>();
  /** What the server named before it would go on with this. */
  const [waits, setWaits] = useState<{ ask: Ask; list: CrossProjectWait[] }>();
  const other = (id: string) => groupOf(groups, id);
  // The ones that can be picked come first.
  const taken = (p: Project) => other(p.id) !== undefined && other(p.id)?.id !== group?.id;
  const listed = [...projects].sort((a, b) => Number(taken(a)) - Number(taken(b)));

  const attempt = async (ask: Ask, run: (agreed: boolean) => Promise<unknown>) => {
    setBusy(ask);
    setError(undefined);
    try {
      await run(waits?.ask === ask);
      onClose();
    } catch (e) {
      const list = waitsOf(e);
      if (list) setWaits({ ask, list });
      else setError(errorMessage(e));
      setBusy(undefined);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = { name, projectIds: [...picked] };
    void attempt('save', async (dropWaits) =>
      onSaved(
        group
          ? await api<ProjectGroup>(`/api/project-groups/${group.id}`, 'PATCH', { ...body, dropWaits })
          : await api<ProjectGroup>('/api/project-groups', 'POST', body),
      ),
    );
  };
  const remove = () =>
    attempt('delete', async (agreed) => {
      await api(`/api/project-groups/${group!.id}${agreed ? '?dropWaits=1' : ''}`, 'DELETE');
      await onDeleted?.();
    });
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
    setWaits(undefined);
  };

  if (deleting && group)
    return (
      <Modal id="delete-group" title={t('Delete {name}?', { name: group.name })} onClose={onClose}>
        <p>{t('Its projects stay as they are. Its instructions and skills are deleted.')}</p>
        {waits?.ask === 'delete' && <WaitsNotice waits={waits.list} />}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn danger" disabled={!!busy} onClick={() => void remove()}>
            {busy ? t('Deleting…') : waits?.ask === 'delete' ? t('Delete anyway') : t('Delete group')}
          </button>
          <button type="button" className="btn btn-ghost" autoFocus onClick={() => setDeleting(false)}>
            {t('Cancel')}
          </button>
        </div>
      </Modal>
    );

  return (
    <Modal id="group-dialog" title={group ? t('Edit group') : t('New group')} onClose={onClose}>
      <form className="group-form" onSubmit={save}>
        <label className="group-field">
          <span>{t('Name')}</span>
          <input
            id="group-name"
            className="input"
            value={name}
            maxLength={GROUP_NAME_MAX}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <fieldset className="group-field">
          <legend>{t('Projects in it')}</legend>
          <ul className="group-picks">
            {listed.map((p) => (
              <li key={p.id}>
                <label className="group-pick">
                  <input
                    type="checkbox"
                    checked={picked.has(p.id)}
                    disabled={taken(p)}
                    onChange={() => toggle(p.id)}
                  />
                  <span className="group-pick-name">{p.name}</span>
                  {taken(p) && (
                    <span className="muted small">
                      {t('Already in {group}', { group: other(p.id)!.name })}
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <p className="muted small">
          {t('Their code, Git repositories, tasks and settings stay as they are.')}
        </p>
        {waits?.ask === 'save' && <WaitsNotice waits={waits.list} />}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions group-actions">
          {group && (
            <button
              type="button"
              className="btn btn-ghost danger group-delete"
              disabled={!!busy}
              onClick={() => setDeleting(true)}
            >
              {t('Delete group')}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!!busy || !name.trim()}>
            {busy
              ? t('Saving…')
              : waits?.ask === 'save'
                ? t('Save anyway')
                : group
                  ? t('Save')
                  : t('Create group')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

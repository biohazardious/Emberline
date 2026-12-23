import {
  GROUP_CONTRACT_MAX,
  GROUP_ROLE_MAX,
  isContractFile,
  previewUrlVariables,
  type Project,
  type ProjectGroup,
  type ProjectGroupMember,
} from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../../api';
import { t } from '../../i18n';
import { Modal } from '../ui/Modal';
import './groups.css';

/** What the other projects' agents are told about one project, and which projects it uses. */
export function GroupProjectDialog({
  group,
  member,
  project,
  others,
  onSaved,
  onClose,
}: {
  group: ProjectGroup;
  member: ProjectGroupMember;
  project: Project;
  others: readonly Project[];
  onSaved: (group: ProjectGroup) => void;
  onClose: () => void;
}) {
  const [role, setRole] = useState(member.role);
  const [contractFile, setContractFile] = useState(member.contractFile);
  const [uses, setUses] = useState(() => new Set(member.uses));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const names = new Map([project, ...others].map((p) => [p.id, p.name]));
  const variables = previewUrlVariables(
    group.projects.map(({ projectId }) => ({ projectId, name: names.get(projectId) ?? '' })),
  );

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const file = contractFile.trim();
    if (file !== '' && !isContractFile(file))
      return setError(t('Give a file inside the project, such as docs/openapi.yaml.'));
    setBusy(true);
    setError(undefined);
    try {
      onSaved(
        await api<ProjectGroup>(`/api/project-groups/${group.id}/projects/${project.id}`, 'PATCH', {
          role,
          contractFile: file,
          uses: [...uses],
        }),
      );
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      id="group-project"
      title={t('{project} in {group}', { project: project.name, group: group.name })}
      onClose={onClose}
    >
      <form className="group-form" onSubmit={(e) => void save(e)}>
        <label className="group-field">
          <span>{t('What it is for')}</span>
          <input
            id="group-role"
            className="input"
            value={role}
            maxLength={GROUP_ROLE_MAX}
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        <label className="group-field">
          <span>{t('File that describes what it offers')}</span>
          <input
            id="group-contract"
            className="input mono"
            value={contractFile}
            maxLength={GROUP_CONTRACT_MAX}
            placeholder="docs/openapi.yaml"
            onChange={(e) => setContractFile(e.target.value)}
          />
          <span className="muted small">
            {t('Agents of the projects that use this one read it when they need it.')}
          </span>
        </label>
        {others.length > 0 && (
          <fieldset className="group-field">
            <legend>{t('Projects it uses')}</legend>
            <ul className="group-picks">
              {others.map((p) => (
                <li key={p.id}>
                  <label className="group-pick">
                    <input
                      type="checkbox"
                      checked={uses.has(p.id)}
                      onChange={() => {
                        const next = new Set(uses);
                        if (!next.delete(p.id)) next.add(p.id);
                        setUses(next);
                      }}
                    />
                    <span className="group-pick-name">
                      {p.name}
                      {uses.has(p.id) && (
                        <code className="mono muted small group-pick-variable">{variables.get(p.id)}</code>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <span className="muted small">
              {t('Its tasks are told what those projects finished lately.')}{' '}
              {t(
                'Its previews start them too, from main, and give the app their addresses in the variables shown.',
              )}
            </span>
          </fieldset>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions group-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t('Saving…') : t('Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

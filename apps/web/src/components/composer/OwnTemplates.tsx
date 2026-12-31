import type { SaveTaskTemplateBody, TaskTemplate } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { t } from '../../i18n';
import { SettingRow } from '../ui/SettingRow';

const TEMPLATES = '/api/factory/templates';
const NAME_MAX = 80;

type Current = Omit<SaveTaskTemplateBody, 'label'>;

/** Saves what New task holds as a template of the person's own, and renames, renews and deletes those. */
export function OwnTemplates({
  templates,
  current,
  onChanged,
  onClose,
}: {
  templates: readonly TaskTemplate[];
  /** What the box and its options hold now. */
  current: Current;
  onChanged: (templates: TaskTemplate[]) => void;
  onClose: () => void;
}) {
  const own = templates.filter((template) => template.own);
  const text = current.promptTemplate.trim();
  const [label, setLabel] = useState(() => (text.split('\n')[0] ?? '').slice(0, NAME_MAX));
  const [renaming, setRenaming] = useState<{ id: string; label: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const send = async (method: 'POST' | 'PUT' | 'DELETE', url: string, body?: SaveTaskTemplateBody) => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(await api<TaskTemplate[]>(url, method, body));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const same = own.find((template) => template.label.toLowerCase() === label.trim().toLowerCase());
  const save = async () => {
    if (!label.trim() || !text || busy) return;
    const body = { ...current, promptTemplate: text, label: label.trim() };
    if (same && !window.confirm(t('Replace the template "{name}" with this text?', { name: same.label })))
      return;
    if (await send(same ? 'PUT' : 'POST', same ? `${TEMPLATES}/${same.id}` : TEMPLATES, body)) onClose();
  };
  const rename = async (template: TaskTemplate) => {
    const { id, promptTemplate, persona, permissionMode, agent, model, labels } = template;
    const name = renaming?.label.trim();
    if (!name || busy) return;
    const body = { label: name, promptTemplate, persona, permissionMode, agent, model, labels };
    if (await send('PUT', `${TEMPLATES}/${id}`, body)) setRenaming(undefined);
  };
  const remove = (template: TaskTemplate) => {
    if (!window.confirm(t('Delete the template "{name}"?', { name: template.label }))) return;
    void send('DELETE', `${TEMPLATES}/${template.id}`);
  };
  /** The box is a form of its own: Enter here must not start the task. */
  const onEnter = (act: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  return (
    <section className="own-templates" aria-labelledby="own-templates-title">
      <h3 id="own-templates-title">{t('My templates')}</h3>
      {text ? (
        <div className="composer-row">
          <input
            type="text"
            className="input"
            aria-label={t('Name of the template')}
            maxLength={NAME_MAX}
            value={label}
            autoFocus
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={onEnter(() => void save())}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !label.trim()}
            onClick={() => void save()}
          >
            {same ? t('Replace') : t('Save as template')}
          </button>
        </div>
      ) : (
        <p className="muted small">{t('Write a task first, then save its text and options here.')}</p>
      )}
      {own.map((template) => (
        <SettingRow
          key={template.id}
          label={template.label}
          control={
            renaming?.id === template.id ? (
              <>
                <input
                  type="text"
                  className="input"
                  aria-label={t('New name of {name}', { name: template.label })}
                  maxLength={NAME_MAX}
                  value={renaming.label}
                  autoFocus
                  onChange={(e) => setRenaming({ id: template.id, label: e.target.value })}
                  onKeyDown={onEnter(() => void rename(template))}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !renaming.label.trim()}
                  onClick={() => void rename(template)}
                >
                  {t('Save')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={t('Rename {name}', { name: template.label })}
                  disabled={busy}
                  onClick={() => setRenaming({ id: template.id, label: template.label })}
                >
                  {t('Rename')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost danger"
                  aria-label={t('Delete {name}', { name: template.label })}
                  disabled={busy}
                  onClick={() => remove(template)}
                >
                  {t('Delete')}
                </button>
              </>
            )
          }
        />
      ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
        {t('Close')}
      </button>
    </section>
  );
}

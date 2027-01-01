import {
  estimateTokens,
  GROUP_FILE_NAME_MAX,
  GROUP_INSTRUCTIONS_MAX,
  type GroupGuidance as Guidance,
  type GroupInstructionFile,
} from '@emberline/protocol';
import { type FormEvent, useRef, useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { language, t } from '../../i18n';
import { keep, readKept, useKeptText } from '../../keptDrafts';
import { toastInfo } from '../../toast';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { FilePicker, type Question, QuestionDialog, TextField, tokensText } from '../skills/parts';
import { SkillList } from '../skills/SkillList';
import { Modal } from '../ui/Modal';
import { MoreMenu } from '../ui/MoreMenu';
import { Switch } from '../ui/Switch';

const draftKey = (groupId: string, fileId: string | undefined) => `group-file\n${groupId}\n${fileId ?? ''}`;

/** The instruction files and skills every agent in a group gets. */
export function GroupGuidance({ groupId }: { groupId: string }) {
  const url = `/api/project-groups/${groupId}/guidance`;
  const guidance = useApi<Guidance>(url, 30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ file?: GroupInstructionFile }>();
  const [question, setQuestion] = useState<Question>();
  const pickFiles = useRef<HTMLInputElement>(null);
  const { data } = guidance;

  const attempt = async (change: () => Promise<Guidance | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await change();
      if (next) guidance.setData(next);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };

  const uploadFiles = async (picked: File[]) => {
    const tooLong = picked.find((f) => f.size > GROUP_INSTRUCTIONS_MAX * 4);
    const files = tooLong
      ? []
      : await Promise.all(picked.map(async (f) => ({ name: f.name, content: await f.text() })));
    const long = tooLong?.name ?? files.find((f) => f.content.length > GROUP_INSTRUCTIONS_MAX)?.name;
    if (long !== undefined) {
      setError(
        t('{name} is longer than {max} characters. Shorten it, or make it a skill.', {
          name: long,
          max: GROUP_INSTRUCTIONS_MAX.toLocaleString(language),
        }),
      );
      return;
    }
    const upload = () =>
      void attempt(async () => {
        const next = await api<Guidance>(`${url}/files`, 'POST', { files });
        for (const f of next.files)
          if (files.some((x) => x.name === f.name)) keep(draftKey(groupId, f.id), null);
        const off = next.files.filter((f) => !f.enabled && files.some((x) => x.name === f.name));
        if (off.length > 0)
          toastInfo(
            t('Switched off, because all files together would be too long: {names}', {
              names: off.map((f) => f.name).join(', '),
            }),
          );
        return next;
      });
    const there = files.filter((f) => data?.files.some((x) => x.name === f.name)).map((f) => f.name);
    if (there.length === 0) return upload();
    setQuestion({
      title: t('Replace {name}?', { name: there.join(', ') }),
      text: t('The text in the group is replaced by the one you chose.'),
      yes: t('Replace'),
      run: upload,
    });
  };

  if (!data)
    return guidance.error === undefined ? null : (
      <p className="banner banner-error" role="alert">
        {errorMessage(guidance.error)}
      </p>
    );
  const cost =
    estimateTokens(data.files.reduce((n, f) => n + (f.enabled ? f.content.length : 0), 0)) +
    data.skills.reduce((n, s) => n + (s.enabled ? s.tokens : 0), 0);

  return (
    <>
      <section className="home-group" aria-labelledby="group-files-title">
        <div className="group-guidance-head">
          <h2 id="group-files-title">
            {t('Instructions for every agent')}{' '}
            {cost > 0 && (
              <span className="muted">{t('~{n} tokens per task', { n: formatTokensCompact(cost) })}</span>
            )}
          </h2>
          <button type="button" className="btn btn-sm" onClick={() => setEditing({})}>
            {t('New file')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => pickFiles.current?.click()}
          >
            {t('Upload files')}
          </button>
          <FilePicker
            inputRef={pickFiles}
            id="group-files-pick"
            multiple
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            onPick={(files) => void uploadFiles(files)}
          />
        </div>
        <div className="home-card ui-card">
          {data.files.length > 0 && (
            <ul className="home-rows">
              {data.files.map((file) => (
                <li key={file.id} className="home-row group-guidance-row">
                  <Switch
                    checked={file.enabled}
                    disabled={busy}
                    ariaLabel={t('Give {name} to the agents', { name: file.name })}
                    onChange={(enabled) =>
                      void attempt(() => api(`${url}/files/${file.id}`, 'PATCH', { enabled }))
                    }
                  />
                  <div className="home-row-main">
                    <button type="button" className="home-row-title" onClick={() => setEditing({ file })}>
                      {file.name}
                    </button>
                    <p className="home-row-meta">
                      <span>{tokensText(estimateTokens(file.content))}</span>
                      {readKept(draftKey(groupId, file.id)) !== null && <span>{t('Not saved')}</span>}
                    </p>
                  </div>
                  <MoreMenu
                    compact
                    ariaLabel={t('More for {name}', { name: file.name })}
                    items={[
                      { label: t('Edit'), onSelect: () => setEditing({ file }) },
                      {
                        label: t('Delete'),
                        danger: true,
                        disabled: busy,
                        onSelect: () =>
                          setQuestion({
                            title: t('Delete {name}?', { name: file.name }),
                            text: t('New tasks no longer get it.'),
                            yes: t('Delete'),
                            run: () => {
                              keep(draftKey(groupId, file.id), null);
                              void attempt(() => api(`${url}/files/${file.id}`, 'DELETE'));
                            },
                          }),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="group-guidance-note">
            <p className="muted small">
              {t(
                "Markdown files with rules, such as: prices are in cents. Every new task in the group gets those that are on. The task and the project's own rules, such as its CLAUDE.md, come first.",
              )}
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      </section>

      <SkillList<Guidance>
        url={`${url}/skills`}
        skills={data.skills}
        draftKey={(id) => draftKey(groupId, id)}
        onChanged={guidance.setData}
      />

      {editing && (
        <InstructionDialog
          key={editing.file?.id ?? ''}
          url={`${url}/files`}
          groupId={groupId}
          file={editing.file}
          taken={data.files.filter((f) => f.id !== editing.file?.id).map((f) => f.name)}
          onSaved={guidance.setData}
          onClose={() => setEditing(undefined)}
        />
      )}
      {question && <QuestionDialog question={question} onClose={() => setQuestion(undefined)} />}
    </>
  );
}

/** Reads and changes one instruction file, or writes a new one. */
function InstructionDialog({
  url,
  groupId,
  file,
  taken,
  onSaved,
  onClose,
}: {
  url: string;
  groupId: string;
  file: GroupInstructionFile | undefined;
  taken: readonly string[];
  onSaved: (next: Guidance) => void;
  onClose: () => void;
}) {
  // What is typed stays when the dialog is closed by mistake.
  const [draft, setDraft] = useKeptText(draftKey(groupId, file?.id));
  const [name, setName] = useState(file?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const stored = file?.content ?? '';
  const text = draft ?? stored;
  const wanted = name.trim();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (taken.includes(wanted)) {
      setError(t('There is already a file named {name}.', { name: wanted }));
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      onSaved(
        file
          ? await api<Guidance>(`${url}/${file.id}`, 'PATCH', { name: wanted, content: text })
          : await api<Guidance>(url, 'POST', { files: [{ name: wanted, content: text }] }),
      );
      setDraft(null);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };
  return (
    <Modal id="group-file" title={file?.name ?? t('New file')} wide onClose={onClose}>
      <form className="group-form" onSubmit={(e) => void save(e)}>
        <label className="group-field">
          <span>{t('Name')}</span>
          <input
            id="group-file-name"
            className="input"
            value={name}
            maxLength={GROUP_FILE_NAME_MAX}
            placeholder="rules.md"
            autoFocus={!file}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <TextField
          path={name}
          text={text}
          maxLength={GROUP_INSTRUCTIONS_MAX}
          startsWithPreview={file !== undefined && draft === null}
          onChange={(next) => setDraft(next, stored)}
        />
        <p className="muted small">{tokensText(estimateTokens(text))}</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions group-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || !wanted || (text === stored && wanted === file?.name)}
          >
            {saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

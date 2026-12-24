import {
  estimateTokens,
  GROUP_FILE_NAME_MAX,
  GROUP_INSTRUCTIONS_MAX,
  type GroupGuidance as Guidance,
  type GroupInstructionFile,
  type GroupSkill,
  type GroupSkillText,
  SKILL_BYTES_MAX,
  SKILL_FILE,
  skillFolders,
  SKILLS_EXIST,
} from '@emberline/protocol';
import { type FormEvent, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { language, t } from '../../i18n';
import { keep, readKept, useKeptText } from '../../keptDrafts';
import { toastInfo } from '../../toast';
import { MarkdownPreview } from '../codeExplorer/MarkdownPreview';
import { readFileAsBase64 } from '../codeExplorer/fileTypes';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { Modal } from '../ui/Modal';
import { MoreMenu } from '../ui/MoreMenu';
import { Switch } from '../ui/Switch';

/** What a folder holds besides the skill: git's data, installed packages, the system's own files. */
const NOT_PART_OF_IT = /(^|\/)(\.git|node_modules|__pycache__|\.DS_Store)(\/|$)/;

const tokensText = (n: number) => t('~{n} tokens', { n: formatTokensCompact(n) });
const draftKey = (groupId: string, fileId: string | undefined) => `group-file\n${groupId}\n${fileId ?? ''}`;

/** A question before something of the person's goes. */
interface Question {
  title: string;
  text: string;
  yes: string;
  run: () => void;
}

/** The instruction files and skills every agent in a group gets. */
export function GroupGuidance({ groupId }: { groupId: string }) {
  const url = `/api/project-groups/${groupId}/guidance`;
  const guidance = useApi<Guidance>(url, 30_000);
  const [busy, setBusy] = useState(false);
  /** Where it went wrong, so that the reason shows there. */
  const [error, setError] = useState<{ at: 'files' | 'skills'; text: string }>();
  const [editing, setEditing] = useState<{ file?: GroupInstructionFile }>();
  const [reading, setReading] = useState<GroupSkill>();
  const [question, setQuestion] = useState<Question>();
  const pickFiles = useRef<HTMLInputElement>(null);
  const pickFolder = useRef<HTMLInputElement>(null);
  const pickSkill = useRef<HTMLInputElement>(null);
  const { data } = guidance;

  const attempt = async (at: 'files' | 'skills', change: () => Promise<Guidance | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await change();
      if (next) guidance.setData(next);
    } catch (e) {
      setError({ at, text: errorMessage(e) });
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
      setError({
        at: 'files',
        text: t('{name} is longer than {max} characters. Shorten it, or make it a skill.', {
          name: long,
          max: GROUP_INSTRUCTIONS_MAX.toLocaleString(language),
        }),
      });
      return;
    }
    const upload = () =>
      void attempt('files', async () => {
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

  const uploadSkills = (picked: File[]) => {
    const all = picked
      .map((file) => ({ file, path: file.webkitRelativePath || file.name }))
      .filter((f) => !NOT_PART_OF_IT.test(f.path));
    const folders = skillFolders(all.map((f) => f.path));
    const files = all.filter((f) => folders.some((folder) => f.path.startsWith(folder)));
    const problem =
      folders.length === 0
        ? t('There is no {file} in this folder.', { file: SKILL_FILE })
        : folders.some(
              (folder) =>
                files.filter((f) => f.path.startsWith(folder)).reduce((n, f) => n + f.file.size, 0) >
                SKILL_BYTES_MAX,
            )
          ? t('A skill can have at most {max} MB.', { max: SKILL_BYTES_MAX / 1024 / 1024 })
          : undefined;
    if (problem) {
      setError({ at: 'skills', text: problem });
      return;
    }
    const upload = (replace: string[]) =>
      void attempt('skills', async () => {
        const body = {
          files: await Promise.all(
            files.map(async (f) => ({ path: f.path, dataBase64: await readFileAsBase64(f.file) })),
          ),
          ...(replace.length > 0 ? { replace: true } : {}),
        };
        try {
          const next = await api<Guidance>(`${url}/skills`, 'POST', body);
          for (const s of next.skills) if (replace.includes(s.name)) keep(draftKey(groupId, s.id), null);
          return next;
        } catch (e) {
          if (!(e instanceof ApiRequestError && e.code === SKILLS_EXIST)) throw e;
          const names = e.data.names as string[];
          setQuestion({
            title: t('Replace {name}?', { name: names.join(', ') }),
            text: t('All files of the skill in the group are replaced by those you chose.'),
            yes: t('Replace'),
            run: () => upload(names),
          });
          return undefined;
        }
      });
    upload([]);
  };

  const picker = (ref: typeof pickFiles, id: string, onPick: (files: File[]) => void, props: object) => (
    <input
      ref={ref}
      id={id}
      type="file"
      hidden
      onChange={(e) => {
        const picked = [...(e.target.files ?? [])];
        // The same file can be chosen again.
        e.target.value = '';
        if (picked.length > 0) onPick(picked);
      }}
      {...props}
    />
  );
  const problem = (at: 'files' | 'skills') =>
    error?.at === at && (
      <p className="form-error" role="alert">
        {error.text}
      </p>
    );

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
          {picker(pickFiles, 'group-files-pick', (files) => void uploadFiles(files), {
            multiple: true,
            accept: '.md,.markdown,.txt,text/markdown,text/plain',
          })}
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
                      void attempt('files', () => api(`${url}/files/${file.id}`, 'PATCH', { enabled }))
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
                              void attempt('files', () => api(`${url}/files/${file.id}`, 'DELETE'));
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
            {problem('files')}
          </div>
        </div>
      </section>

      <section className="home-group" aria-labelledby="group-skills-title">
        <div className="group-guidance-head">
          <h2 id="group-skills-title">{t('Skills')}</h2>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => pickSkill.current?.click()}
          >
            {t('Upload {file}', { file: SKILL_FILE })}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => pickFolder.current?.click()}
          >
            {t('Upload a folder')}
          </button>
          {picker(pickSkill, 'group-skill-pick', uploadSkills, { accept: '.md' })}
          {picker(pickFolder, 'group-skills-pick', uploadSkills, { webkitdirectory: '' })}
        </div>
        <div className="home-card ui-card">
          {data.skills.length > 0 && (
            <ul className="home-rows">
              {data.skills.map((skill) => (
                <li key={skill.id} className="home-row group-guidance-row">
                  <Switch
                    checked={skill.enabled}
                    disabled={busy}
                    ariaLabel={t('Give {name} to the agents', { name: skill.name })}
                    onChange={(enabled) =>
                      void attempt('skills', () => api(`${url}/skills/${skill.id}`, 'PATCH', { enabled }))
                    }
                  />
                  <div className="home-row-main">
                    <button type="button" className="home-row-title" onClick={() => setReading(skill)}>
                      {skill.name}
                    </button>
                    <p className="group-skill-description">{skill.description}</p>
                    <p className="home-row-meta">
                      <span>
                        {skill.files.length === 1
                          ? t('{count} file', { count: skill.files.length })
                          : t('{count} files', { count: skill.files.length })}
                      </span>
                      <span>{tokensText(skill.tokens)}</span>
                      {readKept(draftKey(groupId, skill.id)) !== null && <span>{t('Not saved')}</span>}
                    </p>
                  </div>
                  <MoreMenu
                    compact
                    ariaLabel={t('More for {name}', { name: skill.name })}
                    items={[
                      { label: t('Edit'), onSelect: () => setReading(skill) },
                      {
                        label: t('Delete'),
                        danger: true,
                        disabled: busy,
                        onSelect: () =>
                          setQuestion({
                            title: t('Delete {name}?', { name: skill.name }),
                            text: t('New tasks no longer get it.'),
                            yes: t('Delete'),
                            run: () => {
                              keep(draftKey(groupId, skill.id), null);
                              void attempt('skills', () => api(`${url}/skills/${skill.id}`, 'DELETE'));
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
                'Folders with a {file}. An agent knows only the name and the description, and reads the rest when its task needs it. Skills can hold scripts that agents may run, so add only those you trust.',
                { file: SKILL_FILE },
              )}
            </p>
            {problem('skills')}
          </div>
        </div>
      </section>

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
      {reading && (
        <SkillDialog
          skill={reading}
          groupId={groupId}
          onSaved={guidance.setData}
          url={`${url}/skills/${reading.id}`}
          onClose={() => setReading(undefined)}
        />
      )}
      {question && (
        <Modal id="group-guidance-question" title={question.title} onClose={() => setQuestion(undefined)}>
          <p>{question.text}</p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                setQuestion(undefined);
                question.run();
              }}
            >
              {question.yes}
            </button>
            <button type="button" className="btn btn-ghost" autoFocus onClick={() => setQuestion(undefined)}>
              {t('Cancel')}
            </button>
          </div>
        </Modal>
      )}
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

/** A Markdown text to read or to change. */
function TextField({
  path,
  text,
  maxLength,
  startsWithPreview,
  onChange,
}: {
  path: string;
  text: string;
  maxLength: number;
  startsWithPreview: boolean;
  onChange: (text: string) => void;
}) {
  const [preview, setPreview] = useState(startsWithPreview);
  return (
    <>
      <div className="segmented group-file-view" role="group" aria-label={t('View')}>
        <button
          type="button"
          className={preview ? '' : 'active'}
          aria-pressed={!preview}
          onClick={() => setPreview(false)}
        >
          {t('Edit')}
        </button>
        <button
          type="button"
          className={preview ? 'active' : ''}
          aria-pressed={preview}
          onClick={() => setPreview(true)}
        >
          {t('Preview')}
        </button>
      </div>
      {preview ? (
        <div className="group-file-text">
          <MarkdownPreview path={path} content={text} />
        </div>
      ) : (
        <textarea
          id="group-file-text"
          className="input group-file-text"
          aria-label={t('Text')}
          maxLength={maxLength}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  );
}

/** Reads and changes the `SKILL.md` of a skill; its other files are only listed. */
function SkillDialog({
  skill,
  groupId,
  url,
  onSaved,
  onClose,
}: {
  skill: GroupSkill;
  groupId: string;
  url: string;
  onSaved: (next: Guidance) => void;
  onClose: () => void;
}) {
  const loaded = useApi<GroupSkillText>(url, false);
  const [draft, setDraft] = useKeptText(draftKey(groupId, skill.id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const stored = loaded.data?.text;
  const text = draft ?? stored;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (text === undefined) return;
    setSaving(true);
    setError(undefined);
    try {
      onSaved(await api<Guidance>(url, 'PATCH', { text }));
      loaded.setData({ text });
      setDraft(null);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };
  const problem = error ?? (loaded.error === undefined ? undefined : errorMessage(loaded.error));
  return (
    <Modal id="group-skill" title={skill.name} wide onClose={onClose}>
      <form className="group-form" onSubmit={(e) => void save(e)}>
        {text !== undefined && (
          <>
            <TextField
              path={SKILL_FILE}
              text={text}
              maxLength={SKILL_BYTES_MAX}
              startsWithPreview={draft === null}
              onChange={(next) => setDraft(next, stored)}
            />
            <p className="muted small">
              {t('Keep the name and the description at the top: they tell an agent when to use the skill.')}
            </p>
          </>
        )}
        {skill.files.length > 1 && (
          <div>
            <h3 className="group-skill-files">{t('Files')}</h3>
            <ul className="modal-list">
              {skill.files.map((f) => (
                <li key={f.path}>
                  <code>{f.path}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {problem && (
          <p className="form-error" role="alert">
            {problem}
          </p>
        )}
        <div className="modal-actions group-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || text === undefined || text === stored}
          >
            {saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

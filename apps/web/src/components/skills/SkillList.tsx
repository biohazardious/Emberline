import {
  type Skill,
  SKILL_BYTES_MAX,
  SKILL_FILE,
  skillFolders,
  SKILLS_EXIST,
  SKILLS_MAX,
  type SkillText,
} from '@emberline/protocol';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { keep, readKept, useKeptText } from '../../keptDrafts';
import { readFileAsBase64 } from '../codeExplorer/fileTypes';
import '../groups/groups.css';
import '../home/home.css';
import { Modal } from '../ui/Modal';
import { MoreMenu } from '../ui/MoreMenu';
import { Switch } from '../ui/Switch';
import { FilePicker, type Question, QuestionDialog, TextField, tokensText } from './parts';

/** What a folder holds besides the skill: git's data, installed packages, the system's own files. */
const NOT_PART_OF_IT = /(^|\/)(\.git|node_modules|__pycache__|\.DS_Store)(\/|$)/;

/**
 * The skills of a group or of one project, with what adds, changes and deletes them. Each change
 * answers with `T`, which the owner of the list keeps.
 */
export function SkillList<T extends { skills: Skill[] }>({
  url,
  skills,
  draftKey,
  inSettings = false,
  children,
  onChanged,
}: {
  url: string;
  skills: readonly Skill[];
  /** Where the unsaved text of a skill is kept. */
  draftKey: (skillId: string) => string;
  /** A section of a settings page rather than a card below its title. */
  inSettings?: boolean;
  /** What else there is to say below the list. */
  children?: ReactNode;
  onChanged: (next: T) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState<Skill>();
  const [question, setQuestion] = useState<Question>();
  const pickFolder = useRef<HTMLInputElement>(null);
  const pickSkill = useRef<HTMLInputElement>(null);

  const attempt = async (change: () => Promise<T | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await change();
      if (next) onChanged(next);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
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
        : folders.length > SKILLS_MAX
          ? t(
              'This folder holds {count} skills, but at most {max} fit here. Choose the folder of a single skill.',
              { count: folders.length, max: SKILLS_MAX },
            )
          : folders.some(
                (folder) =>
                  files.filter((f) => f.path.startsWith(folder)).reduce((n, f) => n + f.file.size, 0) >
                  SKILL_BYTES_MAX,
              )
            ? t('A skill can have at most {max} MB.', { max: SKILL_BYTES_MAX / 1024 / 1024 })
            : undefined;
    if (problem) {
      setError(problem);
      return;
    }
    const upload = (replace: string[]) =>
      void attempt(async () => {
        const body = {
          files: await Promise.all(
            files.map(async (f) => ({ path: f.path, dataBase64: await readFileAsBase64(f.file) })),
          ),
          ...(replace.length > 0 ? { replace: true } : {}),
        };
        try {
          const next = await api<T>(url, 'POST', body);
          for (const s of next.skills) if (replace.includes(s.name)) keep(draftKey(s.id), null);
          return next;
        } catch (e) {
          if (!(e instanceof ApiRequestError && e.code === SKILLS_EXIST)) throw e;
          const names = e.data.names as string[];
          setQuestion({
            title: t('Replace {name}?', { name: names.join(', ') }),
            text: t('All files of the skill are replaced by those you chose.'),
            yes: t('Replace'),
            run: () => upload(names),
          });
          return undefined;
        }
      });
    upload([]);
  };

  return (
    <section
      className={inSettings ? 'project-settings-section' : 'home-group'}
      aria-labelledby="group-skills-title"
    >
      <div className="group-guidance-head">
        <h2 id="group-skills-title" className={inSettings ? 'project-settings-section-title' : undefined}>
          {t('Skills')}
        </h2>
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
        <FilePicker inputRef={pickSkill} id="group-skill-pick" accept=".md" onPick={uploadSkills} />
        <FilePicker inputRef={pickFolder} id="group-skills-pick" webkitdirectory="" onPick={uploadSkills} />
      </div>
      <div className={inSettings ? 'group-guidance-plain' : 'home-card ui-card'}>
        {skills.length > 0 && (
          <ul className="home-rows">
            {skills.map((skill) => (
              <li key={skill.id} className="home-row group-guidance-row">
                <Switch
                  checked={skill.enabled}
                  disabled={busy}
                  ariaLabel={t('Give {name} to the agents', { name: skill.name })}
                  onChange={(enabled) => void attempt(() => api(`${url}/${skill.id}`, 'PATCH', { enabled }))}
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
                    {readKept(draftKey(skill.id)) !== null && <span>{t('Not saved')}</span>}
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
                            keep(draftKey(skill.id), null);
                            void attempt(() => api(`${url}/${skill.id}`, 'DELETE'));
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
          {children}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
      {reading && (
        <SkillDialog<T>
          skill={reading}
          draftKey={draftKey(reading.id)}
          onSaved={onChanged}
          url={`${url}/${reading.id}`}
          onClose={() => setReading(undefined)}
        />
      )}
      {question && <QuestionDialog question={question} onClose={() => setQuestion(undefined)} />}
    </section>
  );
}

/** Reads and changes the `SKILL.md` of a skill; its other files are only listed. */
function SkillDialog<T>({
  skill,
  draftKey,
  url,
  onSaved,
  onClose,
}: {
  skill: Skill;
  draftKey: string;
  url: string;
  onSaved: (next: T) => void;
  onClose: () => void;
}) {
  const loaded = useApi<SkillText>(url, false);
  const [draft, setDraft] = useKeptText(draftKey);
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
      onSaved(await api<T>(url, 'PATCH', { text }));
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

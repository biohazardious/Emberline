import {
  type CreateTaskResponse,
  isBrowserCheck,
  modelLabel,
  type Project,
  type Run,
  type TaskTemplate,
  uniqueLabels,
  type TestAccountChoice,
  type Ticket,
} from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addAnswerFiles, answerProblems, type AnswerProblem } from '../../answer';
import { api, errorMessage } from '../../api';
import { labelsOf } from '../../boardFilter';
import { ticketsQuery } from '../../hooks/liveData';
import { useApi } from '../../hooks/useApi';
import { useProjectGroups } from '../../hooks/useProjectGroups';
import { loadTaskDraft, saveTaskDraft, type TaskPreset } from '../../newTask';
import { sortedLabels } from '../../taskFilter';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { Modal } from '../ui/Modal';
import { MoreMenu } from '../ui/MoreMenu';
import { MaterialList } from '../wizard/MaterialList';
import {
  droppedFiles,
  encodeMaterials,
  type MaterialCandidate,
  materialsErrorMessage,
  type WizardMaterial,
} from '../wizard/materials';
import { AttachFiles } from './AttachFiles';
import { agentName, StartNotice, useStartCheck } from './StartNotice';
import { OwnTemplates } from './OwnTemplates';
import { type TaskChoices, TaskOptions } from './TaskOptions';
import { nextNight, startMoment, StartTimeField } from '../StartTime';
import { TestAccountField } from './TestAccountField';
import './composer.css';
import { Select } from '../ui/Select';
import { t, tx } from '../../i18n';

/** Marks a group among the projects of the select. */
const GROUP = 'group:';

/** The one place where work starts: what to do, with files, in which project, now or later. */
export function NewTask({
  projects,
  initialProjectId,
  preset = {},
  onClose,
  onStarted,
  onSaved,
}: {
  projects: readonly Project[];
  initialProjectId: string | null | undefined;
  preset?: TaskPreset;
  onClose: () => void;
  onStarted: (run: Run) => void;
  /** Kept in the Backlog; `problem` says why a start that was asked for did not happen. */
  onSaved: (ticket: Ticket, problem: string | null) => void;
}) {
  const [projectId, setProjectId] = useState(preset.projectId ?? initialProjectId ?? projects[0]?.id);
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  // One project alone has nothing to split across.
  const groups = (useProjectGroups().data ?? []).filter((g) => g.projects.length > 1);
  const [groupId, setGroupId] = useState(preset.groupId);
  const group = groups.find((g) => g.id === groupId);
  // A text another page prepared leaves the person's own draft alone.
  const drafted = preset.text === undefined;
  const place = groupId ? `${GROUP}${groupId}` : (project?.id ?? '');
  const [kept] = useState(() => (drafted ? loadTaskDraft(place) : undefined));
  const [text, setTextState] = useState(preset.text ?? kept?.text ?? '');
  const [files, setFiles] = useState<WizardMaterial[]>(() => addAnswerFiles([], preset.files ?? []).added);
  const [given] = useState(files);
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [choices, setChoices] = useState<TaskChoices>({
    agent: undefined,
    model: 'auto',
    persona: preset.persona ?? 'coder',
    permissionMode: kept?.permissionMode ?? 'auto',
    plan: false,
    autoStart: true,
    labels: [],
  });
  /** The person's pick of a test account, and the project it belongs to. */
  const [account, setAccount] = useState<{ projectId: string; choice: TestAccountChoice }>();
  const [busy, setBusy] = useState<'start' | 'save'>();
  const sending = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // The dialog focuses its first button. A prepared text or a draft is continued, so the cursor goes after it.
  useEffect(() => {
    const field = box.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, []);
  const [error, setError] = useState<string>();
  /** Set once the task is to start at a time instead of now. */
  const [time, setTime] = useState<string>();
  const [managing, setManaging] = useState(false);
  const templates = useApi<TaskTemplate[]>('/api/factory/templates', 60_000);
  const persona = group || choices.plan ? 'product_owner' : choices.persona;
  const check = useStartCheck({
    persona,
    agent: choices.agent,
    model: choices.model,
    projectId: project?.id,
    groupId: group?.id,
  });

  const { data: tickets } = useQuery({ ...ticketsQuery(project?.id ?? ''), enabled: Boolean(project) });
  const knownLabels = useMemo(() => sortedLabels((tickets ?? []).flatMap(labelsOf)), [tickets]);

  if (!project) return null;

  const setText = (value: string) => {
    setTextState(value);
    if (drafted) saveTaskDraft(place, { text: value, permissionMode: choices.permissionMode });
  };
  const change = (next: Partial<TaskChoices>) => {
    setChoices((c) => ({ ...c, ...next }));
    if (drafted && next.permissionMode) saveTaskDraft(place, { text, permissionMode: next.permissionMode });
  };
  /** What is typed goes along to the project it turns out to be for; an empty box shows that one's draft. */
  const moveTo = (value: string) => {
    const group = value.startsWith(GROUP) ? value.slice(GROUP.length) : undefined;
    const goTo = () => {
      setGroupId(group);
      if (!group) setProjectId(value);
    };
    if (!drafted || value === place) return goTo();
    const draft = loadTaskDraft(value);
    const waiting = draft.text.trim();
    const replaces =
      !waiting ||
      waiting === text.trim() ||
      window.confirm(
        t('{name} has an unfinished task of its own: "{text}". Replace it with what you typed here?', {
          name: groups.find((g) => g.id === group)?.name ?? projects.find((p) => p.id === value)?.name ?? '',
          text: waiting.length > 80 ? `${waiting.slice(0, 80)}…` : waiting,
        }),
      );
    goTo();
    // Not replaced: each text stays with its own project, and the box shows the one of the new place.
    if (text.trim() && replaces) {
      saveTaskDraft(place, null);
      saveTaskDraft(value, { text, permissionMode: choices.permissionMode });
      return;
    }
    setTextState(draft.text);
    if (draft.text) setChoices((c) => ({ ...c, permissionMode: draft.permissionMode }));
  };
  const addFiles = (candidates: readonly MaterialCandidate[]) => {
    const { added, problems: refused } = addAnswerFiles(files, candidates);
    if (added.length > 0) setFiles((f) => [...f, ...added]);
    setProblems(answerProblems(refused));
  };

  /** Files, and changes to a prepared text, are kept nowhere: closing asks first. Whether it closed. */
  const leave = (): boolean => {
    const loses =
      files.some((file) => !given.includes(file)) || (!drafted && text.trim() && text !== preset.text);
    if (
      loses &&
      !window.confirm(t('Close without saving? The files you attached and your changes are lost.'))
    )
      return false;
    onClose();
    return true;
  };

  const post = async (kind: 'start' | 'save', request: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(kind);
    setError(undefined);
    try {
      await request();
    } catch (e) {
      setError(materialsErrorMessage(e, files.length > 0) ?? errorMessage(e));
      setBusy(undefined);
    } finally {
      sending.current = false;
    }
  };
  const checksApp = !group && !choices.plan && isBrowserCheck({ title: null, prompt: text });
  const testAccount = account?.projectId === project.id ? account.choice : null;
  const empty = !text.trim() && files.length === 0;
  const startAt = time === undefined || group ? null : startMoment(time);
  /** A time that is over starts nothing, so the box waits for another one. */
  const noTime = time !== undefined && !group && !startAt;
  const submit = (start: boolean) => {
    if (empty || (start && noTime)) return;
    void post(start ? 'start' : 'save', async () => {
      const { agent, model, permissionMode, plan, autoStart, labels } = choices;
      const url = group ? `/api/project-groups/${group.id}/plans` : `/api/projects/${project.id}/tasks`;
      const res = await api<CreateTaskResponse>(url, 'POST', {
        prompt: text.trim(),
        attachments: await encodeMaterials(files),
        persona,
        ...(agent ? { agent, model } : {}),
        permissionMode,
        ...(checksApp && testAccount ? { testAccount } : {}),
        plan,
        autoStart,
        ...(group || plan ? {} : { labels }),
        start,
        ...(start && startAt ? { startAt } : {}),
      });
      if (drafted) saveTaskDraft(place, null);
      if (res.run) onStarted(res.run);
      else onSaved(res.ticket, res.startError);
    });
  };
  const openSession = () =>
    void post('start', async () => {
      const { agent, model, permissionMode } = choices;
      onStarted(
        await api<Run>('/api/runs', 'POST', {
          projectId: project.id,
          persona: choices.persona,
          permissionMode,
          ...(agent ? { agent, model } : {}),
        }),
      );
    });

  const route = check.data?.route;
  const summary = [
    route && agentName(route.agent),
    route && route.model !== 'auto' && modelLabel(route.agent, route.model),
    personaMeta(persona).label,
  ].filter(Boolean);

  return (
    <Modal id="new-task-box" title={t('New task')} onClose={leave}>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) addFiles(droppedFiles(e.dataTransfer));
        }}
      >
        {(projects.length > 1 || group) && (
          <label className="modal-field">
            {t('Project')}
            <Select
              id="task-project"
              className="input"
              value={group ? `${GROUP}${group.id}` : project.id}
              onChange={moveTo}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {groups.length > 0 && (
                <optgroup label={t('Plan across a group')}>
                  {groups.map((g) => (
                    <option key={g.id} value={`${GROUP}${g.id}`}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
        )}
        {group && (
          <p className="muted small">
            {t(
              'An agent splits it into tasks for the projects it concerns, in the right order. You read the plan on the page of the group, and nothing starts before you agree.',
            )}
          </p>
        )}
        <textarea
          id="task-text"
          ref={box}
          className="input"
          rows={4}
          aria-label={t('What should be done?')}
          placeholder={
            group || choices.plan
              ? t('Describe the idea. An agent splits it into tasks.')
              : t('What should be done? The first line becomes the title.')
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length === 0) return;
            e.preventDefault();
            addFiles(droppedFiles(e.clipboardData));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit(true);
            }
          }}
        />
        <div className="composer-row">
          <AttachFiles disabled={Boolean(busy)} onFiles={addFiles} />
          {templates.data && (
            <MoreMenu
              label={t('Templates')}
              ariaLabel={t('Task templates')}
              align="left"
              items={[
                ...templates.data.map((template) => ({
                  id: template.id,
                  label: template.label,
                  description: template.own
                    ? t('Yours, {persona}', { persona: personaMeta(template.persona).label })
                    : personaMeta(template.persona).label,
                  onSelect: () => {
                    const next = text.trim()
                      ? `${text.trimEnd()}\n\n${template.promptTemplate}`
                      : template.promptTemplate;
                    const { persona, permissionMode } = template;
                    setTextState(next);
                    setChoices((c) => ({
                      ...c,
                      persona,
                      permissionMode,
                      // One of the person's own brings all it was saved with.
                      ...(template.own
                        ? {
                            agent: template.agent,
                            model: template.model ?? 'auto',
                            labels: uniqueLabels([...c.labels, ...(template.labels ?? [])]),
                          }
                        : {}),
                    }));
                    if (drafted) saveTaskDraft(place, { text: next, permissionMode });
                  },
                })),
                {
                  id: 'own-templates',
                  label: t('My templates…'),
                  description: t('Save this task as a template, rename or delete one'),
                  onSelect: () => setManaging(true),
                },
              ]}
            />
          )}
        </div>
        {managing && templates.data && (
          <OwnTemplates
            templates={templates.data}
            current={{
              promptTemplate: text,
              persona: choices.persona,
              permissionMode: choices.permissionMode,
              ...(choices.agent ? { agent: choices.agent, model: choices.model } : {}),
              labels: choices.labels,
            }}
            onChanged={templates.setData}
            onClose={() => setManaging(false)}
          />
        )}
        <MaterialList
          materials={files}
          onRemove={busy ? undefined : (id) => setFiles((f) => f.filter((m) => m.id !== id))}
        />
        {problems.map((p) => (
          <p key={p.id} className="form-error" role="alert">
            {p.text}
          </p>
        ))}
        {checksApp && (
          <TestAccountField
            projectId={project.id}
            value={testAccount}
            onChange={(choice) => setAccount({ projectId: project.id, choice })}
            disabled={Boolean(busy)}
            onLeave={(e) => {
              if (!leave()) e.preventDefault();
            }}
          />
        )}
        <Disclosure
          label={
            <>{tx('Options {summary}', { summary: <span className="muted">{summary.join(', ')}</span> })}</>
          }
        >
          <TaskOptions
            value={choices}
            onChange={change}
            onOpenSession={openSession}
            busy={Boolean(busy)}
            acrossGroup={Boolean(group)}
            knownLabels={knownLabels}
          />
        </Disclosure>
        {check.data && (
          <StartNotice
            check={check.data}
            onRefresh={check.refresh}
            onUse={(r) => change({ agent: r.agent, model: 'auto' })}
          />
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {time !== undefined && !group && (
          <StartTimeField id="task-start-at" value={time} onChange={setTime} disabled={Boolean(busy)} />
        )}
        <div className="composer-actions">
          {!group && (
            <button
              id="task-later"
              type="button"
              className="btn btn-ghost composer-time"
              aria-expanded={time !== undefined}
              disabled={Boolean(busy)}
              onClick={() => setTime(time === undefined ? nextNight() : undefined)}
            >
              {time === undefined ? t('Start at a time…') : t('Start now instead')}
            </button>
          )}
          <button
            id="task-save"
            type="button"
            className="btn"
            disabled={empty || Boolean(busy)}
            onClick={() => submit(false)}
          >
            {busy === 'save' ? t('Saving…') : t('Save for later')}
          </button>
          <button
            id="task-start"
            type="submit"
            className="btn btn-primary"
            disabled={empty || noTime || Boolean(busy)}
            title="Ctrl+Enter"
          >
            {busy === 'start'
              ? startAt
                ? t('Saving…')
                : t('Starting…')
              : time !== undefined && !group
                ? t('Start at this time')
                : t('Start')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

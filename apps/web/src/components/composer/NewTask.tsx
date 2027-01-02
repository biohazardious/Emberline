import {
  type CreateTaskResponse,
  isBrowserCheck,
  modelLabel,
  type Project,
  type Run,
  type TaskTemplate,
  type TestAccountChoice,
  type Ticket,
} from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { addAnswerFiles, answerProblems, type AnswerProblem } from '../../answer';
import { api, errorMessage } from '../../api';
import { ticketsQuery } from '../../hooks/liveData';
import { useApi } from '../../hooks/useApi';
import { useProjectGroups } from '../../hooks/useProjectGroups';
import { loadTaskDraft, saveTaskDraft, type TaskPreset, withTemplate } from '../../newTask';
import { personaMeta } from '../PersonaBadge';
import { Disclosure } from '../ui/Disclosure';
import { Modal } from '../ui/Modal';
import { MaterialList } from '../wizard/MaterialList';
import {
  droppedFiles,
  encodeMaterials,
  type MaterialCandidate,
  materialsErrorMessage,
  type WizardMaterial,
} from '../wizard/materials';
import { attachPaste } from '../wizard/paste';
import { AttachFiles } from './AttachFiles';
import { agentName, StartNotice, useStartCheck } from './StartNotice';
import { OwnTemplates } from './OwnTemplates';
import { openOnes, type TaskChoices, TaskOptions } from './TaskOptions';
import { nextNight, startMoment, StartTimeField } from '../StartTime';
import { TemplateMenu } from './TemplateMenu';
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
  /** Files of the drafts that were left for another project's. */
  const [parked, setParked] = useState<ReadonlyMap<string, WizardMaterial[]>>(new Map());
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [choices, setChoices] = useState<TaskChoices>({
    agent: undefined,
    model: 'auto',
    persona: preset.persona ?? 'coder',
    permissionMode: kept?.permissionMode ?? 'auto',
    plan: false,
    autoStart: true,
    labels: [],
    priority: 1,
    dependsOn: [],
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
    const typed = Boolean(text.trim()) || files.length > 0;
    const replaces =
      !waiting ||
      waiting === text.trim() ||
      !typed ||
      window.confirm(
        t('{name} has an unfinished task of its own: "{text}". Replace it with what you typed here?', {
          name: groups.find((g) => g.id === group)?.name ?? projects.find((p) => p.id === value)?.name ?? '',
          text: waiting.length > 80 ? `${waiting.slice(0, 80)}…` : waiting,
        }),
      );
    goTo();
    // Not replaced: each text stays with its own project, files too, and the box shows those of the new place.
    const theirs = parked.get(value) ?? [];
    if (typed && replaces) {
      saveTaskDraft(place, null);
      saveTaskDraft(value, { text, permissionMode: choices.permissionMode });
      setParked(new Map(parked).set(value, []));
      if (!waiting) setFiles([...files, ...theirs]);
      return;
    }
    setParked(new Map(parked).set(place, files).set(value, []));
    setFiles(theirs);
    setProblems([]);
    setTextState(draft.text);
    if (draft.text) setChoices((c) => ({ ...c, permissionMode: draft.permissionMode }));
  };
  const applyTemplate = (template: TaskTemplate) => {
    const next = text.trim() ? `${text.trimEnd()}\n\n${template.promptTemplate}` : template.promptTemplate;
    setTextState(next);
    setChoices((c) => withTemplate(c, template));
    if (drafted) saveTaskDraft(place, { text: next, permissionMode: template.permissionMode });
  };
  const addFiles = (candidates: readonly MaterialCandidate[]) => {
    const { added, problems: refused } = addAnswerFiles(files, candidates);
    if (added.length > 0) setFiles((f) => [...f, ...added]);
    setProblems(answerProblems(refused));
  };

  /** Files, and changes to a prepared text, are kept nowhere: closing asks first. Whether it closed. */
  const loses = (): boolean =>
    [...files, ...[...parked.values()].flat()].some((file) => !given.includes(file)) ||
    Boolean(!drafted && text.trim() && text !== preset.text);
  const leave = (): boolean => {
    if (
      loses() &&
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
      const { agent, model, permissionMode, plan, autoStart, labels, priority } = choices;
      // Another project may have been chosen since, and a task may be done by now.
      const dependsOn = openOnes(choices.dependsOn, tickets ?? []);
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
        ...(group || plan ? {} : { labels, priority, dependsOn }),
        start,
        ...(start && startAt ? { startAt } : {}),
      });
      if (drafted) saveTaskDraft(place, null);
      if (res.run) onStarted(res.run);
      else onSaved(res.ticket, res.startError);
    });
  };
  const openSession = () => {
    // It begins empty, and this window closes.
    if (
      loses() &&
      !window.confirm(
        t('Open a session without them? The files you attached and your changes are not sent, and are lost.'),
      )
    )
      return;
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
  };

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
              disabled={Boolean(busy)}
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
          // What is typed while it is sent would be lost with the box.
          readOnly={Boolean(busy)}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => attachPaste(e, (pasted) => !busy && addFiles(pasted))}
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
            <TemplateMenu
              templates={templates.data}
              disabled={Boolean(busy)}
              onUse={applyTemplate}
              onManage={() => setManaging(true)}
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
            tickets={tickets ?? []}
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

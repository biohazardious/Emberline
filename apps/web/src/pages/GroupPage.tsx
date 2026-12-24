import {
  GROUP_NOTES_MAX,
  type GroupTicket,
  type Project,
  type ProjectGroup,
  RUN_STATUS_LABELS,
  type Run,
} from '@emberline/protocol';
import { FolderGit2 } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { inboxHeading } from '../attention';
import { GroupDialog } from '../components/groups/GroupDialog';
import { GroupProjectDialog } from '../components/groups/GroupProjectDialog';
import '../components/groups/groups.css';
import { GroupPlanCard } from '../components/groups/GroupPlans';
import { AskRow } from '../components/home/AskRow';
import '../components/home/home.css';
import { ProjectTile } from '../components/ProjectTile';
import { StatusMark } from '../components/RunStatus';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { homeGroups } from '../homeGroups';
import { useTicketNames } from '../hooks/ticketNames';
import { useGroupPlans, useGroupTickets } from '../hooks/useProjectGroups';
import { useNewTask } from '../newTask';
import { projectHue } from '../projectHue';
import { projectPath, taskPath } from '../projectPaths';
import { projectRollup, rollupText } from '../projectRollup';
import { useNow } from '../time';
import { t } from '../i18n';
import { useKeptText } from '../keptDrafts';

interface Wait {
  task: GroupTicket;
  for: GroupTicket[];
}

/** Tasks nobody works on yet that wait for a task of another project of the group. */
export function crossProjectWaits(tickets: readonly GroupTicket[]): Wait[] {
  const byId = new Map(tickets.map((x) => [x.id, x]));
  return tickets
    .filter((task) => task.status === 'backlog' || task.status === 'ready')
    .map((task) => ({
      task,
      for: task.dependsOn
        .map((id) => byId.get(id))
        .filter((d): d is GroupTicket => d !== undefined && d.status !== 'done'),
    }))
    .filter((w) => w.for.some((d) => d.projectId !== w.task.projectId));
}

/** One group: what needs you in any of its projects, how they belong together, and the shared notes. */
export function GroupPage({
  group,
  groups,
  projects,
  runs,
  onChanged,
  onOpenRun,
}: {
  group: ProjectGroup;
  groups: readonly ProjectGroup[];
  projects: readonly Project[];
  runs: readonly Run[];
  onChanged: () => Promise<void>;
  onOpenRun: (run: Run) => void;
}) {
  const now = useNow(30_000);
  const [, navigate] = useLocation();
  const [editing, setEditing] = useState(false);
  const [editingProject, setEditingProject] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  // In the order every other list of projects has.
  const members = projects.flatMap((project) => {
    const member = group.projects.find((m) => m.projectId === project.id);
    return member ? [{ member, project }] : [];
  });
  const name = (id: string) => projects.find((p) => p.id === id)?.name ?? '';
  const ids = useMemo(() => new Set(group.projects.map((p) => p.projectId)), [group.projects]);
  const newTask = useNewTask();
  const plans = useGroupPlans(group.id);
  const proposed = plans.data?.filter((p) => p.status === 'proposed') ?? [];
  // A plan is decided on below, with its tasks in view.
  const planRuns = proposed.map((p) => p.runId).join();
  const open = useMemo(
    () =>
      homeGroups(runs.filter((r) => ids.has(r.projectId) && !planRuns.split(',').includes(r.id))).filter(
        (g) => g.kind !== 'done',
      ),
    [runs, ids, planRuns],
  );
  const shown = useMemo(() => open.flatMap((g) => g.runs), [open]);
  const names = useTicketNames(shown);
  const asking = open.find((g) => g.kind === 'needs_you')?.runs ?? [];
  const openAsk = asking.find((r) => r.id === expanded) ?? asking[0];
  const tickets = useGroupTickets(group.id) ?? [];
  const waits = crossProjectWaits(tickets);
  const edited = members.find((m) => m.project.id === editingProject);

  return (
    <div className="home">
      <Link href="/projects" className="phone-only group-back">
        ← {t('Projects')}
      </Link>
      <PageHeader
        title={group.name}
        meta={
          <span className="muted">
            {members.length === 1
              ? t('{count} project', { count: members.length })
              : t('{count} projects', { count: members.length })}
          </span>
        }
        actions={
          <>
            {members.length > 1 && (
              <button
                id="plan-feature"
                type="button"
                // Ember is for what waits for an answer below, when anything does.
                className={`btn btn-sm${asking.length + proposed.length > 0 ? '' : ' btn-primary'}`}
                onClick={() => newTask({ groupId: group.id, onStarted: () => void plans.refresh() })}
              >
                {t('Plan a feature')}
              </button>
            )}
            <button id="edit-group" type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
              {t('Edit group')}
            </button>
          </>
        }
      />
      {proposed.map((plan) => (
        <GroupPlanCard
          // A new proposal starts with every task chosen.
          key={`${plan.ticketId} ${JSON.stringify(plan.tasks)}`}
          groupId={group.id}
          plan={plan}
          tickets={tickets}
          projectName={name}
        />
      ))}
      {open.map(({ kind, runs: list }) => (
        <section key={kind} className="home-group" aria-labelledby={`group-${kind}`}>
          <h2 id={`group-${kind}`}>
            {t(RUN_STATUS_LABELS[kind])} <span className="muted">{list.length}</span>
          </h2>
          <ul className="home-rows home-card ui-card">
            {list.map((run) => (
              <AskRow
                key={run.id}
                run={run}
                name={inboxHeading(run, names)}
                projectName={name(run.projectId)}
                now={now}
                onOpen={() => onOpenRun(run)}
                open={run.id === openAsk?.id}
                onExpand={() => setExpanded(run.id)}
              />
            ))}
          </ul>
        </section>
      ))}
      {waits.length > 0 && (
        <section className="home-group" aria-labelledby="group-waits">
          <h2 id="group-waits">
            {t('Waiting for another project')} <span className="muted">{waits.length}</span>
          </h2>
          <ul className="home-rows home-card ui-card">
            {waits.map(({ task, for: blockers }) => (
              <li key={task.id} className="home-row">
                <StatusMark kind="waiting" />
                <div className="home-row-main">
                  <Link href={taskPath(task.projectId, task.id)} className="home-row-title">
                    {task.title}
                  </Link>
                  <p className="home-row-meta">
                    <span>{task.key}</span>
                    <span className="project-name" data-hue={projectHue(task.projectId)}>
                      {name(task.projectId)}
                    </span>
                    {blockers.map((b) => (
                      <span key={b.id}>
                        {t('Waits for {key} in {project}', { key: b.key, project: name(b.projectId) })}
                      </span>
                    ))}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="home-group" aria-labelledby="group-projects">
        <h2 id="group-projects">{t('Projects')}</h2>
        {members.length === 0 ? (
          <EmptyState icon={FolderGit2} title={t('No projects in this group yet.')} />
        ) : (
          <ul className="home-rows home-card ui-card">
            {members.map(({ member, project }) => {
              const rollup = projectRollup(runs, project.id);
              const uses = member.uses.map(name);
              const usedBy = members
                .filter((m) => m.member.uses.includes(project.id))
                .map((m) => m.project.name);
              return (
                <li key={project.id} className="home-row project-row group-project">
                  <ProjectTile id={project.id} name={project.name} />
                  <div className="home-row-main">
                    <Link href={projectPath(project.id)} className="home-row-title">
                      {project.name}
                    </Link>
                    <p className="home-row-meta">
                      {member.role && <span>{member.role}</span>}
                      {member.contractFile && (
                        <Link href={projectPath(project.id, 'code', { file: member.contractFile })}>
                          {t('Offers {file}', { file: member.contractFile })}
                        </Link>
                      )}
                      <span>{rollupText(rollup)}</span>
                    </p>
                  </div>
                  <span className="group-links">
                    {uses.length > 0 && <span>{t('Uses {projects}', { projects: uses.join(', ') })}</span>}
                    {uses.length > 0 && usedBy.length > 0 && <br />}
                    {usedBy.length > 0 && (
                      <span>{t('Used by {projects}', { projects: usedBy.join(', ') })}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={t('Edit {name}', { name: project.name })}
                    onClick={() => setEditingProject(project.id)}
                  >
                    {t('Edit')}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <GroupNotes key={group.id} group={group} onChanged={onChanged} />
      {editing && (
        <GroupDialog
          group={group}
          groups={groups}
          projects={projects}
          onSaved={onChanged}
          onDeleted={async () => {
            navigate('/projects');
            await onChanged();
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {edited && (
        <GroupProjectDialog
          group={group}
          member={edited.member}
          project={edited.project}
          others={members.filter((m) => m !== edited).map((m) => m.project)}
          onSaved={() => void onChanged()}
          onClose={() => setEditingProject(undefined)}
        />
      )}
    </div>
  );
}

function GroupNotes({ group, onChanged }: { group: ProjectGroup; onChanged: () => Promise<void> }) {
  /** Null while the stored notes are shown unchanged. */
  const [draft, setDraft] = useKeptText(`group-notes\n${group.id}`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      await api(`/api/project-groups/${group.id}`, 'PATCH', { notes: draft });
      await onChanged();
      setDraft(null);
    } catch (err) {
      setError(errorMessage(err));
    }
    setSaving(false);
  };
  return (
    <section className="home-group" aria-labelledby="group-notes-title">
      <h2 id="group-notes-title">{t('Notes for every agent in this group')}</h2>
      <form className="group-notes home-card ui-card" onSubmit={(e) => void save(e)}>
        <textarea
          id="group-notes"
          className="input"
          aria-labelledby="group-notes-title"
          rows={4}
          maxLength={GROUP_NOTES_MAX}
          value={draft ?? group.notes}
          placeholder={t('What all of them must know, such as: prices are in cents')}
          onChange={(e) => setDraft(e.target.value, group.notes)}
        />
        <p className="muted small">
          {t('Each new task gets them with its project summary, where that is on.')}
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="btn btn-sm"
          disabled={saving || draft === null || draft.trim() === group.notes}
        >
          {saving ? t('Saving…') : t('Save notes')}
        </button>
      </form>
    </section>
  );
}

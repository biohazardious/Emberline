import { labelsOf } from '../../boardFilter';
import { PRIORITY_LABELS, sortedLabels } from '../../taskFilter';
import type { GroupTicket, Ticket, TicketStatus } from '@emberline/protocol';
import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { runsOn } from '../../localModels';
import { runPath, taskPath } from '../../projectPaths';
import { useProjects } from '../../hooks/useProjects';
import { groupOf, useGroupTickets, useProjectGroups } from '../../hooks/useProjectGroups';
import { dependencyCandidates } from '../../ticketDeps';
import { timeAgo } from '../../time';
import { BOARD_COLUMNS, columnLabel } from '../../boardColumns';
import { IssueChips } from '../BoardCard';
import { LabelField } from '../LabelField';
import { personaMeta } from '../PersonaBadge';
import { AttachFiles } from '../composer/AttachFiles';
import { MaterialList } from '../wizard/MaterialList';
import { ico } from '../SectionState';
import type { DrawerCtx } from './boardMeta';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

export function DrawerDetailsSection({ ctx }: { ctx: DrawerCtx }) {
  const {
    ticket,
    allTickets,
    run,
    persona: chosen,
    title,
    setTitle,
    body,
    setBody,
    priority,
    setPriority,
    files,
    fileProblems,
    addFiles,
    removeFile,
    dirty,
    discard,
    busyAction,
    setBusyAction,
    save,
    onChanged,
    onMove,
  } = ctx;
  const persona = personaMeta(run?.persona ?? chosen);
  const [depError, setDepError] = useState<string>();
  const groups = useProjectGroups();
  const projects = useProjects();
  const group = groupOf(groups.data, ticket.projectId);
  // Tasks of the other projects of its group can be waited for too.
  const elsewhere = (useGroupTickets(group?.id) ?? []).filter((x) => x.projectId !== ticket.projectId);
  const byId = new Map<string, GroupTicket>([...elsewhere, ...allTickets].map((x) => [x.id, x]));
  const candidates = dependencyCandidates<GroupTicket>(ticket, [...allTickets, ...elsewhere]);
  const projectName = (id: string) => projects.data?.find((p) => p.id === id)?.name ?? '';
  const own = candidates.filter((c) => c.projectId === ticket.projectId);
  const others = (group?.projects ?? []).flatMap(({ projectId }) => {
    const tasks = candidates.filter(
      (c) => c.projectId === projectId && projectId !== ticket.projectId && c.status !== 'done',
    );
    return tasks.length > 0 ? [{ projectId, tasks }] : [];
  });
  const none = own.length === 0 && others.length === 0;

  const setDependsOn = async (next: string[]) => {
    setBusyAction('deps');
    setDepError(undefined);
    try {
      onChanged(await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', { dependsOn: next }));
    } catch (e) {
      setDepError(errorMessage(e));
    } finally {
      setBusyAction(undefined);
    }
  };

  // Shown at once; the answer of the last change replaces it.
  const [labels, setLabels] = useState<string[]>();
  const [labelError, setLabelError] = useState<string>();
  const labelChange = useRef(0);
  const saveLabels = async (next: string[]) => {
    const change = ++labelChange.current;
    setLabels(next);
    setLabelError(undefined);
    try {
      onChanged(await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', { labels: next }));
    } catch (e) {
      setLabelError(errorMessage(e));
    } finally {
      if (labelChange.current === change) setLabels(undefined);
    }
  };

  const option = (task: GroupTicket) => (
    <option key={task.id} value={task.id}>
      {task.key} {task.title}
    </option>
  );

  return (
    <section className="drawer-section" aria-label={t('Details')}>
      <div className="drawer-section-head">
        <h2>{t('Details')}</h2>
        {dirty && (
          <button type="button" className="btn btn-sm btn-ghost" disabled={!!busyAction} onClick={discard}>
            {t('Discard changes')}
          </button>
        )}
        <button
          id="drawer-save"
          type="button"
          className="btn btn-sm"
          disabled={!dirty || !!busyAction || !title.trim()}
          onClick={() => void save()}
        >
          {busyAction === 'save' ? t('Saving…') : t('Save')}
        </button>
      </div>

      <input
        id="drawer-title"
        className="input drawer-title"
        aria-label={t('Title')}
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
      />
      <IssueChips external={ticket.external} />
      <dl className="drawer-facts">
        <dt>{t('Persona')}</dt>
        <dd title={persona.hint}>{persona.label}</dd>
        {/* Two agents on one task stand side by side further down. */}
        {run && !run.contender && (
          <>
            <dt>{t('Agent')}</dt>
            <dd>{runsOn(run)}</dd>
          </>
        )}
      </dl>
      <textarea
        id="drawer-body"
        className="input drawer-body"
        aria-label={t('Description')}
        rows={5}
        placeholder={t('Details, acceptance criteria, files to inspect…')}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {addFiles && (
        <div>
          <AttachFiles disabled={!!busyAction} onFiles={addFiles} />
        </div>
      )}
      <MaterialList materials={files} onRemove={busyAction ? undefined : removeFile} />
      {fileProblems.map((p) => (
        <p key={p.id} className="form-error" role="alert">
          {p.text}
        </p>
      ))}

      {ticket.completion && (
        <section className="drawer-completion" aria-label={t('Completion')}>
          <div className="drawer-completion-head">
            <span className="drawer-label">{t('Completion')}</span>
            {ticket.completion.blockers.length > 0 && (
              <span className="badge mono drawer-completion-blocked">{t('blocked')}</span>
            )}
          </div>
          <p className="drawer-completion-summary">{ticket.completion.summary}</p>
          {ticket.completion.blockers.length > 0 && (
            <ul className="drawer-completion-blockers">
              {ticket.completion.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
          {ticket.completion.handoff && (
            <>
              <div className="muted small">{t('Handoff')}</div>
              <p className="drawer-completion-handoff">{ticket.completion.handoff}</p>
            </>
          )}
          <div className="muted small">
            <Link href={runPath(ticket.completion.runId)}>{t('The run that finished it')}</Link>,{' '}
            {timeAgo(ticket.completion.at)}
          </div>
        </section>
      )}

      <div className="drawer-grid-row">
        <label className="drawer-field" htmlFor="drawer-status">
          <span>{t('Column')}</span>
          <Select
            id="drawer-status"
            className="input"
            value={ticket.status}
            onChange={(chosen) => onMove(chosen as TicketStatus)}
          >
            {BOARD_COLUMNS.map((c) => (
              <option key={c.status} value={c.status}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="drawer-field" htmlFor="drawer-priority">
          <span>{t('Priority')}</span>
          <Select
            id="drawer-priority"
            className="input"
            value={priority}
            onChange={(chosen) => setPriority(Number(chosen))}
          >
            {PRIORITY_LABELS.map((label, value) => (
              <option key={label} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <LabelField
        id="drawer-labels"
        labels={labels ?? ticket.labels}
        known={sortedLabels(allTickets.flatMap(labelsOf))}
        onChange={(next) => void saveLabels(next)}
      />
      {labelError && (
        <p className="form-error" role="alert">
          {labelError}
        </p>
      )}

      <div className="dep-editor">
        <label className="drawer-label" htmlFor="drawer-dep-add">
          {t('Depends on')}
        </label>
        {ticket.dependsOn.length > 0 && (
          <ul className="dep-list">
            {ticket.dependsOn.map((id) => {
              const dep = byId.get(id);
              return (
                <li key={id} className="dep-item">
                  {dep ? (
                    <>
                      <Link href={taskPath(dep.projectId, dep.id)} className="mono dep-key">
                        {dep.key}
                      </Link>
                      <span className="dep-title">
                        {dep.title}
                        {dep.projectId !== ticket.projectId && (
                          <span className="muted"> {projectName(dep.projectId)}</span>
                        )}
                      </span>
                      <span className="badge badge-soft">{columnLabel(dep.status)}</span>
                    </>
                  ) : (
                    <span className="mono muted dep-title">{id}</span>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('Remove dependency {key}', { key: dep?.key ?? id })}
                    disabled={!!busyAction}
                    onClick={() => void setDependsOn(ticket.dependsOn.filter((d) => d !== id))}
                  >
                    {ico(X)}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <Select
          id="drawer-dep-add"
          className="input"
          value=""
          disabled={!!busyAction || none}
          onChange={(chosen) => chosen && void setDependsOn([...ticket.dependsOn, chosen])}
        >
          <option value="" data-prompt>
            {none ? t('None available') : t('Add dependency…')}
          </option>
          {own.map(option)}
          {others.map(({ projectId, tasks }) => (
            <optgroup key={projectId} label={projectName(projectId)}>
              {tasks.map(option)}
            </optgroup>
          ))}
        </Select>
        {depError && (
          <p className="form-error" role="alert">
            {depError}
          </p>
        )}
      </div>
    </section>
  );
}

import {
  type AgentModelId,
  type AgentPersona,
  type PermissionMode,
  routingTag,
  type Run,
  type Ticket,
  type TicketStatus,
  type TwoAgentsChoice,
  withoutRouteTag,
  withRouteTag,
} from '@emberline/protocol';
import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useModalFocus } from '../../hooks/useModalFocus';
import { Link, useLocation } from 'wouter';
import { addAnswerFiles, answerProblems, type AnswerProblem } from '../../answer';
import { api, errorMessage } from '../../api';
import { useKeptForm } from '../../keptDrafts';
import { useRuns } from '../../hooks/liveData';
import { runPath } from '../../projectPaths';
import { timeAgo } from '../../time';
import { RunLink } from '../run/AttemptChain';
import { contendersOf, TwoResults } from '../run/TwoResults';
import { StatusLabel } from '../RunStatus';
import { ico } from '../SectionState';
import { Disclosure } from '../ui/Disclosure';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { encodeMaterials, type WizardMaterial } from '../wizard/materials';
import '../composer/composer.css';
import { columnLabel } from '../../boardColumns';
import { dropIntoInProgress } from '../../ticketDeps';
import type { DrawerCtx } from './boardMeta';
import { DrawerDetailsSection } from './DrawerDetailsSection';
import { DrawerStartSection } from './DrawerStartSection';
import { DrawerUsageSection } from './DrawerUsageSection';
import './board-ux.css';
import { t } from '../../i18n';

/** A task's own details, and starting it. What an agent did for it is on the run's page. */
export function TicketDrawer({
  ticket,
  allTickets,
  run,
  onClose,
  onChanged,
  armStart,
  onMove,
  onStep,
  place,
  moveError,
  onDiscard,
}: {
  ticket: Ticket;
  allTickets: Ticket[];
  /** The task's newest run. */
  run: Run | undefined;
  onClose: () => void;
  onChanged: (ticket: Ticket) => void;
  /** Changes (non-zero) when a drop asks this drawer to confirm starting a blocked ticket. */
  armStart: number;
  /** `mode`: what is chosen here, for a move that starts an agent. */
  onMove: (status: TicketStatus, mode: PermissionMode) => void;
  /** One place up (-1) or down (1) in its column. */
  onStep: (by: -1 | 1) => void;
  place: { first: boolean; last: boolean };
  /** Why the last move from here failed. */
  moveError?: string | undefined;
  /** Moves the ticket to Done without merging its branch. */
  onDiscard: () => Promise<void>;
}) {
  const [, navigate] = useLocation();
  const { runs } = useRuns();
  // The agent a task was given is a line in its text; it is shown and changed as a choice of its own.
  const tag = routingTag(ticket.body);
  const saved = {
    title: ticket.title,
    body: tag ? withoutRouteTag(ticket.body) : ticket.body,
    agent: tag?.agent,
    model: (tag?.model ?? 'auto') as AgentModelId,
    priority: ticket.priority,
    persona: (ticket.persona ?? 'coder') as AgentPersona,
  };
  // Kept while the drawer is closed: a press beside it must not cost a long description.
  const form = useKeptForm(`task/${ticket.id}`, saved);
  const { title, body, priority, persona, agent, model } = form.values;
  const [files, setFiles] = useState<WizardMaterial[]>([]);
  const [problems, setProblems] = useState<AnswerProblem[]>([]);
  const [mode, setMode] = useState<PermissionMode>(ticket.permissionMode ?? 'auto');
  const savingMode = useRef(Promise.resolve());
  /** Saved at once: a start from the board must not give the agent more freedom than was chosen here. */
  const chooseMode = (next: PermissionMode) => {
    setMode(next);
    setError(undefined);
    savingMode.current = savingMode.current.then(async () => {
      try {
        onChanged(await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', { permissionMode: next }));
      } catch (e) {
        setMode(ticket.permissionMode ?? 'auto');
        setError(errorMessage(e));
      }
    });
  };
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const [confirmStart, setConfirmStart] = useState(armStart > 0);
  useEffect(() => {
    if (armStart > 0) setConfirmStart(true);
  }, [armStart]);

  const blockerKey = ticket.blockedBy.map((b) => b.id).join(',');
  const seenBlockers = useRef(blockerKey);
  useEffect(() => {
    if (seenBlockers.current === blockerKey) return;
    seenBlockers.current = blockerKey;
    setConfirmStart(false);
  }, [blockerKey]);

  const dirty =
    title.trim() !== ticket.title ||
    body !== saved.body ||
    agent !== saved.agent ||
    model !== saved.model ||
    files.length > 0 ||
    priority !== ticket.priority ||
    persona !== (ticket.persona ?? 'coder');

  const panelRef = useRef<HTMLElement>(null);
  /** What is typed is kept, files are not: closing asks first. */
  const mayLoseFiles = () =>
    files.length === 0 || window.confirm(t('Close without saving? The files you attached are lost.'));
  const close = () => {
    if (mayLoseFiles()) onClose();
  };
  useModalFocus(panelRef, close);

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };

  const saveTyped = async () => {
    const sent = { title, body, priority, persona, agent, model };
    onChanged(
      await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', {
        title,
        body: agent ? withRouteTag(body, { agent, model }) : body,
        priority,
        persona,
        ...(files.length > 0 ? { attachments: await encodeMaterials(files) } : {}),
      }),
    );
    form.forget(sent);
    setFiles((now) => now.filter((file) => !files.includes(file)));
  };

  const save = () =>
    act('save', async () => {
      await saveTyped();
    });

  const start = () => {
    if (ticket.blockedBy.length > 0 && !confirmStart) {
      setConfirmStart(true);
      return;
    }
    setConfirmStart(false);
    void act('start', async () => {
      if (dirty) await saveTyped();
      const res = await api<{ ticket: Ticket; run: Run }>(`/api/tickets/${ticket.id}/start`, 'POST', {
        permissionMode: mode,
        persona,
      });
      onChanged(res.ticket);
      navigate(runPath(res.run.id));
    });
  };

  const startTwo = (agents: [TwoAgentsChoice, TwoAgentsChoice]) =>
    void act('start-two', async () => {
      if (dirty) await saveTyped();
      const res = await api<{ ticket: Ticket; runs: Run[] }>(`/api/tickets/${ticket.id}/two-agents`, 'POST', {
        agents,
        permissionMode: mode,
        persona,
      });
      onChanged(res.ticket);
      navigate(runPath(res.runs[0]!.id));
    });

  const remove = () =>
    act('delete', async () => {
      if (!confirm(t('Delete {key}? Its runs, branch and worktree are kept.', { key: ticket.key }))) return;
      await api(`/api/tickets/${ticket.id}`, 'DELETE');
      form.forget();
      onClose();
    });

  const live = Boolean(run && !run.endedAt);
  const stopFirst = live || run?.state === 'rate_limited';
  const two = useMemo(() => contendersOf(runs, ticket.id), [runs, ticket.id]);
  const earlier = useMemo(
    () =>
      (runs ?? [])
        .filter((r) => r.ticketId === ticket.id && r.id !== run?.id && !r.contender)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [runs, ticket.id, run?.id],
  );

  const more: MoreMenuItem[] = [
    { id: 'move-up', label: t('Move up'), disabled: place.first, onSelect: () => onStep(-1) },
    { id: 'move-down', label: t('Move down'), disabled: place.last, onSelect: () => onStep(1) },
    ...(run?.branch && ticket.status !== 'done' && two.length === 0
      ? [
          {
            id: 'close-without-merge',
            label: t('Move to Done without merging'),
            disabled: Boolean(busy),
            onSelect: () => {
              if (mayLoseFiles()) void act('done', onDiscard);
            },
          },
        ]
      : []),
    {
      id: 'delete-ticket',
      label: t('Delete task'),
      danger: true,
      disabled: Boolean(busy) || stopFirst,
      description: stopFirst ? t('Stop the run first') : undefined,
      onSelect: () => void remove(),
    },
  ];

  const startsAgent = ticket.status !== 'in_progress' && dropIntoInProgress(ticket, live) === 'start';
  const merges = ticket.status !== 'done' && Boolean(run?.branch);
  /** What an agent starts on, and what is merged, is what stands here. Done closes the task. */
  const moveTo = (status: TicketStatus) => {
    if (status === ticket.status) return;
    if (!dirty || !(status === 'done' || (status === 'in_progress' && startsAgent)))
      return onMove(status, mode);
    if (!title.trim()) return setError(t('The task needs a title.'));
    void act('save', async () => {
      await saveTyped();
      onMove(status, mode);
    });
  };

  const ctx: DrawerCtx = {
    ticket,
    allTickets,
    run,
    persona,
    title,
    setTitle: (title) => form.set({ title }),
    body,
    setBody: (body) => form.set({ body }),
    priority,
    setPriority: (priority) => form.set({ priority }),
    dirty,
    discard: () => {
      form.forget();
      setFiles([]);
      setProblems([]);
    },
    files,
    fileProblems: problems,
    addFiles:
      live || ticket.status === 'done'
        ? undefined
        : (candidates) => {
            const { added, problems: refused } = addAnswerFiles(files, candidates);
            setFiles((now) => [...now, ...added]);
            setProblems(answerProblems(refused));
          },
    removeFile: (id) => setFiles((now) => now.filter((file) => file.id !== id)),
    busyAction: busy,
    setBusyAction: setBusy,
    save,
    onChanged,
    onMove: moveTo,
    moveNote: [
      startsAgent && t('Choosing {column} starts an agent.', { column: columnLabel('in_progress') }),
      merges && t('Choosing {column} merges its work.', { column: columnLabel('done') }),
    ]
      .filter(Boolean)
      .join(' '),
  };

  return (
    <div className="drawer-backdrop" onClick={close}>
      <aside
        ref={panelRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-key"
        onClickCapture={(e) => {
          // A link leaves the task as closing it does, unless it opens in another tab.
          const link = (e.target as Element).closest('a[href]');
          if (!link || e.ctrlKey || e.metaKey || e.shiftKey || link.getAttribute('target') === '_blank')
            return;
          if (mayLoseFiles()) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="drawer-head">
          <span id="drawer-key" className="card-key mono">
            {ticket.key}
          </span>
          {run && <StatusLabel status={run.status} />}
          <div className="drawer-head-actions">
            {run && (
              <Link id="drawer-run" href={runPath(run.id)} className="btn btn-sm btn-primary">
                {t('Open run')}
              </Link>
            )}
            <MoreMenu items={more} ariaLabel={t('Task actions')} />
            <button
              id="drawer-close"
              type="button"
              className="icon-btn"
              aria-label={t('Close')}
              onClick={close}
            >
              {ico(X)}
            </button>
          </div>
        </header>

        {(error ?? moveError) && (
          <p className="form-error drawer-error" role="alert">
            {error ?? moveError}
          </p>
        )}
        <DrawerDetailsSection ctx={ctx} />
        {two.length > 0 && <TwoResults ticketId={ticket.id} runs={two} />}
        {run && <DrawerUsageSection key={run.state} ticketId={ticket.id} live={live} />}

        {!live && ticket.status !== 'done' && two.length === 0 && (
          <DrawerStartSection
            ticket={ticket}
            again={run !== undefined}
            route={{ agent, model }}
            routeSaved={agent === saved.agent && model === saved.model}
            onRoute={(route) => form.set(route)}
            persona={persona}
            onPersona={(persona) => form.set({ persona })}
            permissionMode={mode}
            onPermissionMode={chooseMode}
            confirming={confirmStart}
            busy={busy === 'start'}
            disabled={Boolean(busy) || !title.trim()}
            onStart={start}
            onStartAt={(startAt) =>
              void act('start-at', async () => {
                if (startAt && dirty) await saveTyped();
                onChanged(
                  await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', {
                    startAt,
                    ...(startAt ? { permissionMode: mode } : {}),
                  }),
                );
              })
            }
            busyTwo={busy === 'start-two'}
            onStartTwo={startTwo}
            onTestAccount={(testAccount) =>
              void act('account', async () =>
                onChanged(await api<Ticket>(`/api/tickets/${ticket.id}`, 'PATCH', { testAccount })),
              )
            }
          />
        )}

        {earlier.length > 0 && (
          <section className="drawer-section" aria-label={t('Earlier runs')}>
            <Disclosure label={t('Earlier runs ({count})', { count: earlier.length })}>
              <ul className="drawer-runs">
                {earlier.map((r) => (
                  <li key={r.id}>
                    <RunLink run={r} /> <span className="muted">{timeAgo(r.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          </section>
        )}
      </aside>
    </div>
  );
}

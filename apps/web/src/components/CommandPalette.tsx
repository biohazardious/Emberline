import { type Project, RUN_STATUS_LABELS, type Run, type SchedulerState } from '@emberline/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { inboxHeading } from '../attention';
import { needsYouRuns } from '../homeGroups';
import { projectPath } from '../projectPaths';
import { toastError } from '../toast';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  badge?: string;
  keywords?: string;
  run: () => void | Promise<void>;
}

export function CommandPalette({
  open,
  onClose,
  projects,
  runs,
  scheduler,
  onNewTask,
  onNewProject,
  onInspectRun,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  runs: Run[];
  scheduler: SchedulerState | undefined;
  onNewTask: () => void;
  onNewProject: () => void;
  onInspectRun: (runId: string) => void;
  onLogout: () => void;
}) {
  const [, navigate] = useLocation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onDialogClose = () => onClose();
    dialog.addEventListener('close', onDialogClose);

    const onBackdropClick = (event: MouseEvent) => {
      if ('closedBy' in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };
    dialog.addEventListener('click', onBackdropClick);
    return () => {
      dialog.removeEventListener('close', onDialogClose);
      dialog.removeEventListener('click', onBackdropClick);
    };
  }, [onClose]);

  const items = useMemo<CommandItem[]>(() => {
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const run = (r: Run, group: string): CommandItem => ({
      id: `run-${r.id}`,
      group,
      label: inboxHeading(r, new Map()).title,
      meta: projectName.get(r.projectId),
      badge: RUN_STATUS_LABELS[r.status.kind],
      keywords: `run agent ${r.branch ?? ''}`,
      run: () => onInspectRun(r.id),
    });
    const waiting = needsYouRuns(runs);
    const go = (id: string, label: string, to: string, keywords: string): CommandItem => ({
      id: `nav-${id}`,
      group: 'Go to',
      label,
      keywords,
      run: () => navigate(to),
    });

    return [
      ...waiting.map((r) => run(r, 'Needs you')),
      {
        id: 'act-new-task',
        group: 'Do',
        label: 'New task',
        keywords: 'start agent run request',
        run: onNewTask,
      },
      {
        id: 'act-new-project',
        group: 'Do',
        label: 'Add project',
        keywords: 'new import clone repository',
        run: onNewProject,
      },
      go('home', 'Home', '/', 'overview inbox runs dashboard'),
      go('watch', 'Watch several agents', '/?view=watch', 'fleet terminals live'),
      go('projects', 'Projects', '/projects', 'list repositories'),
      go('settings', 'Settings', '/settings', 'theme providers updates'),
      go('docker', 'Docker', '/settings?tab=docker', 'settings engine compose containers'),
      ...projects.flatMap((p) => {
        const page = (id: string, label: string, to: string, keywords: string): CommandItem => ({
          id: `${id}-${p.id}`,
          group: p.name,
          label,
          keywords,
          run: () => navigate(to),
        });
        return [
          page('tasks', 'Tasks', projectPath(p.id), 'board kanban tickets'),
          page('plan', 'Plan', projectPath(p.id, 'tasks', { view: 'plan' }), 'roadmap ideas brainstorm'),
          page('code', 'Code', projectPath(p.id, 'code'), 'files editor'),
          page('preview', 'Preview', projectPath(p.id, 'code', { view: 'preview' }), 'demo live'),
          page('builds', 'Builds', projectPath(p.id, 'code', { view: 'builds' }), 'outputs artifacts'),
          page('browser', 'Browser', projectPath(p.id, 'code', { view: 'browser' }), 'live web server'),
          page('worktrees', 'Worktrees', projectPath(p.id, 'code', { view: 'worktrees' }), 'clean up'),
          page('shells', 'Shells', projectPath(p.id, 'code', { view: 'shells' }), 'terminal bash claude'),
          page('git', 'Git', projectPath(p.id, 'git'), 'commits branches roll back'),
          page('settings', 'Project settings', projectPath(p.id, 'settings'), 'repository jobs budget'),
        ];
      }),
      ...runs
        .filter((r) => r.status.kind !== 'needs_you')
        .slice(0, 12)
        .map((r) => run(r, 'Runs')),
      ...(scheduler?.window
        ? [
            {
              id: 'act-quota-resume',
              group: 'Do',
              label: 'Resume paused agents now',
              meta: 'Does not wait for the usage limit to reset',
              keywords: 'quota rate limit window',
              run: async () => {
                await api('/api/scheduler/resume', 'POST');
              },
            },
          ]
        : []),
      ...[1, 2, 3, 4].map((n) => ({
        id: `act-concurrency-${n}`,
        group: 'Do',
        label: `Run ${n} agent${n === 1 ? '' : 's'} at once`,
        meta: scheduler?.maxConcurrentRuns === n ? 'Current setting' : undefined,
        keywords: 'max parallel runs concurrency',
        run: async () => {
          await api('/api/scheduler', 'PATCH', { maxConcurrentRuns: n });
        },
      })),
      {
        id: 'act-logout',
        group: 'Do',
        label: 'Sign out',
        keywords: 'logout account',
        run: onLogout,
      },
    ];
  }, [projects, runs, scheduler, navigate, onNewTask, onNewProject, onInspectRun, onLogout]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return items;
    return items.filter((item) => {
      const haystack = [item.label, item.group, item.meta ?? '', item.badge ?? '', item.keywords ?? '']
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const execute = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    Promise.resolve(item.run()).catch((e: unknown) => {
      toastError(errorMessage(e));
    });
  };

  return (
    <dialog ref={dialogRef} id="command-palette" className="cmd-dialog" closedby="any" aria-label="Search">
      <div className="cmd-box">
        <header className="cmd-head">
          <input
            ref={inputRef}
            id="cmd-input"
            className="cmd-input"
            aria-label="Search pages, runs and actions"
            placeholder="Search pages, runs and actions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[activeIndex]);
              }
            }}
          />
          <kbd className="kbd">Esc</kbd>
        </header>
        <ul className="cmd-list" role="listbox">
          {filtered.length === 0 && <li className="cmd-empty muted">Nothing matches.</li>}
          {filtered.map((item, idx) => (
            <li
              key={item.id}
              role="option"
              aria-selected={idx === activeIndex}
              className={`cmd-item${idx === activeIndex ? ' active' : ''}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => execute(item)}
            >
              <span className="cmd-group">{item.group}</span>
              <span className="cmd-label">{item.label}</span>
              {item.meta && <span className="cmd-meta">{item.meta}</span>}
              {item.badge && <span className="badge">{item.badge}</span>}
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

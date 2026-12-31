import {
  type Project,
  type Run,
  type SchedulerState,
  SEARCH_MIN_LENGTH,
  type SearchHit,
  type SearchResponse,
} from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api, errorMessage } from '../api';
import { inboxHeading } from '../attention';
import { needsYouRuns } from '../homeGroups';
import { projectPath, runPath, taskPath } from '../projectPaths';
import { statusName } from '../runStatus';
import { toastError, toastInfo } from '../toast';
import './command-palette.css';
import { helpPath, searchHelp } from './help/topics';
import { searchSettings, settingsPath } from './settings/sections';
import { fold, t } from '../i18n';

/** Long enough to skip the letters of a word being typed, short enough to feel direct. */
const SEARCH_DELAY_MS = 250;

const HIT_GROUP: Record<SearchHit['kind'], string> = {
  task: t('Tasks'),
  run: t('Runs'),
  answer: t('Said in runs'),
};

/** What the server finds for `text` in tasks, runs and what was said in them; the last answer stays while typing. */
function useSearchHits(text: string, open: boolean) {
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const enabled = open && asked.length >= SEARCH_MIN_LENGTH;
  const query = useQuery({
    queryKey: ['search', asked],
    queryFn: () => api<SearchResponse>(`/api/search?q=${encodeURIComponent(asked)}`),
    enabled,
    placeholderData: (previous) => previous,
    staleTime: 10_000,
  });
  const hits = enabled ? (query.data?.hits ?? []) : [];
  // Until the answer for these words is here, only what is known to match them stays in the list.
  const current = asked === text.trim() && !query.isPlaceholderData;
  const words = fold(text).split(/\s+/).filter(Boolean);
  const matches = (hit: SearchResponse['hits'][number]) => {
    const shown = fold(`${hit.title} ${hit.excerpt ?? ''}`);
    return words.every((word) => shown.includes(word));
  };
  return {
    hits: current ? hits : hits.filter(matches),
    searching: text.trim().length >= SEARCH_MIN_LENGTH && (asked !== text.trim() || query.isFetching),
    failed: enabled && query.isError,
  };
}

interface CommandItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  /** The words around a match, below the label. */
  excerpt?: string;
  badge?: string;
  keywords?: string;
  /** The task a run works on. */
  ticketId?: string | null;
  /** The run is over: its task says more. */
  over?: boolean;
  run: () => void | Promise<void>;
}

/** The chosen row, scrolled into the list when the arrow keys move past its edge. */
const keepInView = (row: HTMLElement | null) => row?.scrollIntoView?.({ block: 'nearest' });

export function CommandPalette({
  open,
  onClose,
  projects,
  runs,
  scheduler,
  onNewTask,
  onNewProject,
  onOpenRun,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  runs: Run[];
  scheduler: SchedulerState | undefined;
  onNewTask: () => void;
  onNewProject: () => void;
  onOpenRun: (run: Run) => void;
  onLogout: () => void;
}) {
  const [, navigate] = useLocation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  // The row the person moved to, by id: results that arrive later must not change it. Null: the first.
  const [chosen, setChosen] = useState<string | null>(null);
  const found = useSearchHits(query, open);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      setQuery('');
      setChosen(null);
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
      ticketId: r.ticketId,
      over: r.status.kind === 'done',
      badge: statusName(r.status),
      keywords: t('run agent {branch}', { branch: r.branch ?? '' }),
      run: () => onOpenRun(r),
    });
    const waiting = needsYouRuns(runs);
    const go = (id: string, label: string, to: string, keywords: string): CommandItem => ({
      id: `nav-${id}`,
      group: t('Go to'),
      label,
      keywords,
      run: () => navigate(to),
    });

    return [
      ...waiting.map((r) => run(r, t('Needs you'))),
      {
        id: 'act-new-task',
        group: t('Do'),
        label: t('New task'),
        keywords: t('start agent run request'),
        run: onNewTask,
      },
      {
        id: 'act-new-project',
        group: t('Do'),
        label: t('Add project'),
        keywords: t('new import clone repository'),
        run: onNewProject,
      },
      go('home', t('Home'), '/', t('overview inbox runs dashboard')),
      go('running', t('Running'), '/running', t('fleet watch several agents terminals live')),
      go('projects', t('Projects'), '/projects', t('list repositories')),
      go('settings', t('Settings'), '/settings', t('theme providers updates')),
      go('help', t('Help'), '/help', t('guide documentation how to introduction')),
      go('docker', 'Docker', '/settings?tab=docker', t('settings engine compose containers')),
      ...projects.flatMap((p) => {
        const page = (id: string, label: string, to: string, keywords: string): CommandItem => ({
          id: `${id}-${p.id}`,
          group: p.name,
          label,
          keywords,
          run: () => navigate(to),
        });
        return [
          page('tasks', t('Tasks'), projectPath(p.id), t('board kanban tickets')),
          page(
            'plan',
            t('Plan'),
            projectPath(p.id, 'tasks', { view: 'plan' }),
            t('roadmap ideas brainstorm'),
          ),
          page('code', t('Code'), projectPath(p.id, 'code'), t('files editor')),
          page('preview', t('Preview'), projectPath(p.id, 'code', { view: 'preview' }), t('demo live')),
          page('builds', t('Builds'), projectPath(p.id, 'code', { view: 'builds' }), t('outputs artifacts')),
          page('browser', t('Browser'), projectPath(p.id, 'code', { view: 'browser' }), t('live web server')),
          page('worktrees', t('Worktrees'), projectPath(p.id, 'code', { view: 'worktrees' }), t('clean up')),
          page(
            'shells',
            t('Shells'),
            projectPath(p.id, 'code', { view: 'shells' }),
            t('terminal bash claude'),
          ),
          page(
            'analysis',
            t('Analysis'),
            projectPath(p.id, 'analysis'),
            t('security scan report vulnerabilities bugs trivy gitleaks semgrep'),
          ),
          page('git', 'Git', projectPath(p.id, 'git'), t('commits branches roll back')),
          page('settings', t('Project settings'), projectPath(p.id, 'settings'), t('repository jobs budget')),
        ];
      }),
      ...runs
        .filter((r) => r.status.kind !== 'needs_you')
        .slice(0, 12)
        .map((r) => run(r, t('Runs'))),
      ...(scheduler
        ? [
            {
              id: 'act-finishing',
              group: t('Do'),
              label: scheduler.finishing ? t('Start tasks again') : t('Finish this, then stop'),
              meta: scheduler.finishing ? undefined : t('Agents finish what they do; nothing new starts'),
              keywords: t('pause stop queue maintenance update restart'),
              run: async () => {
                await api('/api/scheduler', 'PATCH', { finishing: !scheduler.finishing });
                toastInfo(
                  scheduler.finishing
                    ? t('New tasks start again.')
                    : t('Agents finish what they do, and nothing new starts.'),
                );
              },
            },
          ]
        : []),
      ...(scheduler?.window
        ? [
            {
              id: 'act-quota-resume',
              group: t('Do'),
              label: t('Resume paused agents now'),
              meta: t('Does not wait for the usage limit to reset'),
              keywords: t('quota rate limit window'),
              run: async () => {
                await api('/api/scheduler/resume', 'POST');
                toastInfo(t('Paused agents go on now.'));
              },
            },
          ]
        : []),
      ...[1, 2, 3, 4].map((n) => ({
        id: `act-concurrency-${n}`,
        group: t('Do'),
        label: n === 1 ? t('Run {n} agent at once', { n }) : t('Run {n} agents at once', { n }),
        meta: scheduler?.maxConcurrentRuns === n ? t('Current setting') : undefined,
        keywords: t('max parallel runs concurrency'),
        run: async () => {
          await api('/api/scheduler', 'PATCH', { maxConcurrentRuns: n });
          toastInfo(
            n === 1 ? t('{n} agent runs at once now.', { n }) : t('{n} agents run at once now.', { n }),
          );
        },
      })),
      {
        id: 'act-logout',
        group: t('Do'),
        label: t('Sign out'),
        keywords: t('logout account'),
        run: onLogout,
      },
    ];
  }, [projects, runs, scheduler, navigate, onNewTask, onNewProject, onOpenRun, onLogout]);

  const filtered = useMemo(() => {
    const terms = fold(query.trim()).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return items;
    const about = new Set<string>();
    const tasks = new Set(found.hits.filter((hit) => hit.kind === 'task').map((hit) => hit.id));
    const local = items.filter((item) => {
      const haystack = fold(
        [item.label, item.group, item.meta ?? '', item.badge ?? '', item.keywords ?? ''].join(' '),
      );
      if (!terms.every((term) => haystack.includes(term))) return false;
      // A task is one result: its run while that goes on, else the task itself.
      if (!item.ticketId) return true;
      if (about.has(item.ticketId) || (item.over && tasks.has(item.ticketId))) return false;
      about.add(item.ticketId);
      return true;
    });
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const known = new Set(local.map((item) => item.id));
    const hits = found.hits
      // What is listed by its title already needs no second line.
      .filter(
        (hit) =>
          !known.has(`run-${hit.id}`) && !about.has((hit.kind === 'task' ? hit.id : hit.ticketId) ?? ''),
      )
      .map((hit): CommandItem => ({
        id: `${hit.kind}-${hit.id}`,
        group: HIT_GROUP[hit.kind],
        label: hit.title,
        excerpt: hit.excerpt ?? undefined,
        meta: projectName.get(hit.projectId),
        run: () => navigate(hit.kind === 'task' ? taskPath(hit.projectId, hit.id) : runPath(hit.id)),
      }));
    const settings = searchSettings(query).map(({ section, label }): CommandItem => ({
      id: `setting-${section.id}-${label}`,
      group: t('Settings'),
      label,
      meta: section.label,
      run: () => navigate(settingsPath(section.id, label)),
    }));
    const help = searchHelp(query).map(({ id, label }): CommandItem => ({
      id: `help-${id}`,
      group: t('Help'),
      label,
      run: () => navigate(helpPath(id)),
    }));
    // What was typed most likely names work; pages and actions come after it.
    const isRun = (item: CommandItem) => item.id.startsWith('run-');
    return [...local.filter(isRun), ...hits, ...local.filter((item) => !isRun(item)), ...settings, ...help];
  }, [items, query, found.hits, projects, navigate]);

  useEffect(() => setChosen(null), [query]);

  const activeIndex = Math.max(
    0,
    filtered.findIndex((item) => item.id === chosen),
  );
  const move = (by: number) => {
    if (filtered.length === 0) return;
    setChosen(filtered[(activeIndex + by + filtered.length) % filtered.length]!.id);
  };

  const execute = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    Promise.resolve(item.run()).catch((e: unknown) => {
      toastError(errorMessage(e));
    });
  };

  return (
    <dialog
      ref={dialogRef}
      id="command-palette"
      className="cmd-dialog"
      closedby="any"
      aria-label={t('Search')}
    >
      <div className="cmd-box">
        <header className="cmd-head">
          <input
            ref={inputRef}
            id="cmd-input"
            className="cmd-input"
            aria-label={t('Search tasks, runs, answers and settings')}
            placeholder={t('Search tasks, runs, answers and settings')}
            role="combobox"
            aria-expanded
            aria-controls="cmd-list"
            aria-activedescendant={filtered[activeIndex] ? `cmd-${filtered[activeIndex].id}` : undefined}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                move(1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                move(-1);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[activeIndex]);
              }
            }}
          />
          <kbd className="kbd">{t('Esc')}</kbd>
          <button type="button" className="icon-btn cmd-close" aria-label={t('Close')} onClick={onClose}>
            <X className="icon" aria-hidden />
          </button>
        </header>
        {found.failed && (
          <p className="cmd-empty form-error" role="alert">
            {t('Tasks and answers could not be searched. Try again in a moment.')}
          </p>
        )}
        {filtered.length === 0 && !found.failed && (
          <p className="cmd-empty muted" role="status">
            {found.searching ? t('Searching…') : t('Nothing matches.')}
          </p>
        )}
        <ul id="cmd-list" className="cmd-list" role="listbox" aria-label={t('Results')}>
          {filtered.map((item, idx) => (
            <li
              key={item.id}
              id={`cmd-${item.id}`}
              ref={idx === activeIndex ? keepInView : undefined}
              role="option"
              aria-selected={idx === activeIndex}
              className={`cmd-item${idx === activeIndex ? ' active' : ''}`}
              onMouseEnter={() => setChosen(item.id)}
              onClick={() => execute(item)}
            >
              <span className="cmd-group">{item.group}</span>
              <span className="cmd-label">
                {item.label}
                {item.excerpt && <span className="cmd-excerpt">{item.excerpt}</span>}
              </span>
              {item.meta && <span className="cmd-meta">{item.meta}</span>}
              {item.badge && <span className="badge">{item.badge}</span>}
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

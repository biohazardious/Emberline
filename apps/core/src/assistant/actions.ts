/**
 * What the assistant can do and look at in Emberline itself. A model only names an entry of these two
 * lists: what it wants to see is read here and told to it, what it wants done stands on a card, and the
 * person's press carries it out through the API's own routes, with the checks a press on the page has.
 * What needs work in the project's files is a task for an agent instead.
 */
import {
  type AssistantAction,
  type AssistantProposal,
  AssistantActionId,
  type AssistantTask,
  ASSISTANT_ACTIONS_MAX,
  ASSISTANT_GROUP_ENTRIES_MAX,
  type BackupsResponse,
  type ClaudeUsageTelemetry,
  type DeployView,
  type GitCommitDetail,
  type GitCommitsPage,
  type GitPageStatus,
  type MainPreviewStatus,
  type ProjectUsageResponse,
  type Run,
  type RunMergeUndo,
  type RunRecovery,
  type RunTimeline,
  type ScheduledJob,
  type SearchResponse,
  type SyncWorktreeResponse,
  type SystemStatus,
  TicketLabels,
  type Ticket,
  type TicketUsage,
  type ToolchainStatusResponse,
  type UpdatesResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceFileListResponse,
  type AnalysesView,
  type Analysis,
  AnalysisTopic,
  isScanTopic,
  type StartAnalysisBody,
} from '@emberline/protocol';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/index.js';
import { projects } from '../db/schema.js';
import { serverRow } from '../deploy/servers.js';
import { plainReason } from '../disk.js';
import { mainPreviewComposeProjectName } from '../docker/engine.js';
import { getFactorySettings } from '../factory/settings.js';
import { conflict, notFound, PROJECT_GONE } from '../errors.js';
import type { RunService } from '../runs/service.js';
import { knownSecrets } from '../secrets/known.js';
import { maskSecrets } from '../secrets/patterns.js';
import { clipText } from '../text/control-chars.js';
import { clean, oneLine } from '../tickets/project-summary.js';
import type { TicketService } from '../tickets/service.js';
import { appText } from './app-facts.js';
import { dockerFilesTask } from './app-fix.js';
import { ALREADY_THERE, applyGroupStep, projectsNamed, readGroupStep } from './grouping.js';
import { planDocker, startInDocker } from './in-docker.js';
import { ALL_PROJECTS, type AssistantScope, leftOutText, ownGroup, type NameOf } from './scope.js';

/** One request to the API; throws with its message when it is refused. */
export type Call = <T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object) => Promise<T>;

export interface ActionServices {
  db: Db;
  runs: RunService;
  tickets: TicketService;
  call: Call;
}

const text = z
  .union([z.string(), z.number(), z.boolean()])
  .transform((v) => String(v).trim())
  .catch('')
  .default('');
export const DraftAction = z.object({
  do: z.string(),
  project: text,
  task: text,
  name: text,
  text,
  value: text,
  path: text,
  labels: text,
});
export type DraftAction = z.infer<typeof DraftAction>;
export const DraftLook = z.object({ what: z.string(), project: text, task: text, path: text, text });
export type DraftLook = z.infer<typeof DraftLook>;

interface Spec {
  /** For the model: what it does, and which fields it reads. */
  does: string;
  on: 'project' | 'task' | 'schedule' | 'emberline' | 'group';
}

export const ACTIONS: Record<AssistantActionId, Spec> = {
  run_app: {
    on: 'project',
    does: 'starts the app of the project from main, also after it was stopped, and gives the person an address that opens on their phone and other devices, also for an API. "path": what to open first, such as /api/time; leave it out for an app with pages. Never say that this runs in Docker',
  },
  run_in_docker: {
    on: 'project',
    does: 'the same in Docker, as a container: for every wish that says Docker, container or compose, whether to run the app or to dockerize or containerize the project. When the project has no files for Docker yet, an agent writes them as part of this and the app then starts by itself, so never propose a task for them. "path" as for run_app',
  },
  stop_app: { on: 'project', does: 'stops the running app' },
  start_task: { on: 'task', does: 'lets an agent start on a task that is there already' },
  tell_agent: {
    on: 'task',
    does: 'answers the agent of a task, or tells it something more. "text": the message, in the person\'s sense',
  },
  stop_agent: { on: 'task', does: 'stops the agent of a task; its files stay' },
  check_again: { on: 'task', does: 'runs the checks of a task again after they failed' },
  merge_task: { on: 'task', does: 'merges the finished work of a task into main and closes the task' },
  undo_merge: { on: 'task', does: 'takes the merged work of a task out of main again; later work stays' },
  change_task: {
    on: 'task',
    does: 'changes a task: "name" its new title, "text" its new description, "value" where it goes: backlog, ready or done (closed without a merge), "labels" all labels it should have then, with commas between them, those it keeps too, or none to take all away. Leave out what stays',
  },
  delete_task: { on: 'task', does: 'deletes a task for good' },
  push: { on: 'project', does: 'pushes main to its Git server' },
  pull: { on: 'project', does: 'brings what is new on the Git server into the project' },
  analyze: {
    on: 'project',
    does: `looks the whole project over and puts what it finds in a report on its Analysis page; nothing is changed. For every wish to check, scan, audit or examine the project as a whole, never a task. "value": what to look for, with commas between them; leave it out for everything. After the first time, agents read only what changed unless the person chose a full reading. Without AI: packages (known vulnerabilities in packages), keys (leaked passwords and keys), code (risky code). An agent that reads the project and uses tokens: security, bugs, ui (design and use), speed, ideas (what could be added or simpler)`,
  },
  add_schedule: {
    on: 'project',
    does: 'lets an agent do something again and again. "name": a short name, "value": when, as a cron expression with five fields in the person\'s time, "text": everything the agent needs to know each time',
  },
  run_schedule: { on: 'schedule', does: 'starts a schedule once now. "name": its name' },
  switch_schedule: {
    on: 'schedule',
    does: 'turns a schedule on or off. "name": its name, "value": on or off',
  },
  delete_schedule: { on: 'schedule', does: 'deletes a schedule for good. "name": its name' },
  back_up: { on: 'emberline', does: 'makes a backup of Emberline now' },
  update_agents: { on: 'emberline', does: 'updates the programs of all agents to their newest version' },
  clean_docker: { on: 'emberline', does: 'removes containers, images and build leftovers that nothing uses' },
  delete_project: {
    on: 'project',
    does: 'deletes a project with its tasks and files for good; only in the chat about all projects or about its group',
  },
  create_group: {
    on: 'group',
    does: 'puts projects that are there already together into a new group. "name": the name the person gave, or else one you choose the way a person would write it, such as what the names of the projects have in common, like Shop for Shop API and Shop Web, "project": the short names of all its projects, with commas between them',
  },
  add_to_group: {
    on: 'group',
    does: 'puts projects into a group that is there. "name": the group, "project": the projects, with commas between them',
  },
  leave_group: {
    on: 'group',
    does: 'takes projects out of their group; the projects stay. "project": the projects, with commas between them',
  },
  rename_group: { on: 'group', does: 'gives a group another name. "name": the group, "value": its new name' },
};

export const LOOKS = {
  app: 'whether the app of "project" runs, its address, whether it has the newest main, and what it printed last, also why it failed',
  task: 'the task with the key "task": its description, how far it is, what its agent said last, why it waits, the address of its own preview and the tokens it used',
  changes:
    'what the work of the task "task" changed, line by line. "path": one file of it, when you want only that',
  files: 'the names of the files of "project", below the folder "path" when you give one',
  file: 'what stands in the file "path" of "project"',
  git: 'the branches of "project", what is not pushed or pulled, and its last commits and the address of its repository',
  analysis: 'the newest analysis of "project": how far it is, and what it found',
  schedules: 'what runs again and again in "project"',
  deploy: 'which version of "project" is live on its server, what is newer, and how the last deploys ended',
  docker: 'the containers of Emberline, and what takes disk space',
  usage:
    'how much of their limits the agents have used and when these start again, and the tokens of the last days; with "project" also its own',
  emberline:
    'the version of Emberline and its agents, whether there are newer ones, the installed SDKs, and what is wrong with the server',
  backups: 'the backups of Emberline',
  search: 'finds "text" in all tasks and in what agents said',
} as const;
type Look = keyof typeof LOOKS;

/** In one answer. */
const LOOKS_MAX = 5;
const LOOK_CHARS = 6_000;
/** Files that hold keys: never told to a model, whoever asks. */
const SECRET_FILE =
  /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)[^/]*|\.npmrc|\.netrc|\.pypirc|\.htpasswd|\.git-credentials|kubeconfig|id_[a-z0-9]+|[^/]*\.(?:pem|key|p12|pfx|jks|keystore|tfvars|tfstate)|(?:credentials|secrets?)(?:\.[^/]*)?)$/i;
/** Folders that do: an address in .git/config can have a token in it. */
const SECRET_FOLDER = /(?:^|\/)\.(?:git|ssh|aws|azure|gnupg|kube|docker)(?:\/|$)/i;

/** Asked of the file that is opened in the end, not of the words that lead to it. */
const holdsKeys = (file: string): boolean => SECRET_FILE.test(file) || SECRET_FOLDER.test(file);

/** A path below the project's folder in its shortest form: "sub/../.env/" is ".env". */
const plainPath = (value: string): string =>
  path.posix.normalize(value.replaceAll('\\', '/')).replace(/^\/+|\/+$/g, '');

const DOCKER = /docker|container|konteyner|compose/i;
/** "Dockerize it", "docker'da çalıştır": short enough to say nothing about how. */
const PLAIN_DOCKER =
  /^(?=.{1,60}$).*(?:(?:docker|container)i[sz]e|\b(?:in|with|as) (?:a )?(?:docker|container)\b|(?:docker|konteyner)['’]?(?:[dt][ae]|[ae]|l[ae]|\s+ile)(?!\p{L}))/isu;

/** What is done with the app of a project, from any chat. */
export const APP_ACTIONS: ReadonlySet<string> = new Set(['run_app', 'run_in_docker', 'stop_app']);

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A path of the app itself: never another address. */
export function appPath(value: string): string {
  const page = value.trim();
  if (!page || page.length > 300 || /[\s\\\p{Cc}]/u.test(page)) return '';
  const own = page.startsWith('/') ? page : `/${page}`;
  return own.startsWith('//') || own === '/' || page.includes('://') ? '' : own;
}

export const actionRules = (): string =>
  [
    '# What you can do yourself',
    '"actions": what Emberline does right after the person\'s press on the card, for wishes that need no work in the files of a project. Each has "do" and the fields it names; "project" is the short name in backticks, "task" the key such as ABC-12; when the chat is about several projects, name the "project" with every "task". When a wish needs several steps, such as grouping two projects and running both, put all of them into this one list, one entry for each project. Fill the list as soon as the person wants one of these, in the order they have to happen, and leave "tasks" and "changes" empty with it. Say in "reply" in one sentence what will happen; the card has the button, so do not ask.',
    ...AssistantActionId.options.map((id) => `- ${id}: ${ACTIONS[id].does}.`),
    'Never tell the person to run a command, open a terminal or use localhost: when they want to see, try or reach their app, that is run_app. Do not say that the app runs unless you were told so or looked.',
    'Emberline tells you the address of an app while it runs, and "look" at app finds it for every project. Write exactly that address wherever the person needs it: a request with curl or another program stands complete in a code block, ready to copy, with the address, the path and the data it needs. Never write another address, localhost instead of it, or a placeholder such as <address>. When the app does not run or is still starting, write none: propose run_app, or run_in_docker when they want it in Docker, and say that you can give the full request once it runs.',
    'A group holds the projects that make one product, such as a backend and its frontend; a project is in one group at most, so to move one, propose leave_group first and then add_to_group or create_group. When the person wants projects grouped, linked or managed together, that is one of these steps, in any chat and for any project you were told of. A short word such as "group them" is enough: in the chat of a project it means this project with the one that clearly belongs with it, by its name or by what was said before, or with the only other one there is. Propose it at once then, and ask which ones only when several could be meant. For projects that are not there yet use "new_project" or "new_group" instead.',
    'run_app, run_in_docker, stop_app and "look" at app work in every chat for every project you were told of, also for one that the chat is not about: name it in "project". Never tell the person to go to another chat for that.',
    'Whatever is not on this list and not a setting but can be done with the files of a project, such as changing, fixing, explaining in depth or adding something, is a task for an agent: propose that. Say that something cannot be done only when neither fits, and then what comes closest.',
    'The bare address of an API shows only an error. So before run_app for an API, or for an app you know nothing about, find a path that answers a plain GET: with "look", first the "file" README.md and the "files", then the file with its routes. Only when that shows none, go without.',
    '',
    '# What you can look at',
    `"look": when you need to know more before you can answer or propose something, ask for it here instead of guessing or asking the person: a list of at most ${LOOKS_MAX}, each with "what" and its fields; with "task" also its "project" when the chat is about several. Leave everything else empty then and "reply" short: the person does not see it, and you are asked again with what was found. Leave it out as soon as you know enough.`,
    ...Object.entries(LOOKS).map(([what, does]) => `- ${what}: ${does}.`),
    'Files that hold passwords or keys are never shown.',
    'Never say from memory or from a name what is in a file, what the app printed or what an agent said: look first, also when the chat spoke of it before.',
  ].join('\n');

export class Actions {
  constructor(private readonly s: ActionServices) {}

  /** The task, or what was wrong with its name: two projects can have a task with the same key. */
  private task(scope: AssistantScope, { task: key, project }: Pick<DraftAction, 'task' | 'project'>) {
    const only = project ? this.project(scope, project) : undefined;
    if (project && !only) return 'It named a project that this chat is not about.';
    const found = (only ? [only] : scope.projects).flatMap((p) =>
      this.s.tickets.list(p.id).filter((ticket) => same(ticket.key, key)),
    );
    if (found.length > 1) return 'Several projects have a task with this key, and it did not say which one.';
    return found[0] ?? 'It named a task that does not exist.';
  }

  private project(scope: AssistantScope, name: string): AssistantScope['projects'][number] | undefined {
    if (!name && scope.projects.length === 1) return scope.projects[0];
    const one = scope.projects.find((p) => same(p.slug, name) || p.id === name);
    if (one) return one;
    const named = scope.projects.filter((p) => same(p.name, name));
    return named.length === 1 ? named[0] : undefined;
  }

  /** The agent's work that a step about this task is meant for. */
  latestRun(taskId: string): string | null {
    return this.s.runs.latestRunForTicket(taskId)?.id ?? null;
  }

  private async schedule(
    scope: AssistantScope,
    { name, project }: Pick<DraftAction, 'name' | 'project'>,
  ): Promise<ScheduledJob | null> {
    const all = await this.s.call<ScheduledJob[]>('GET', '/api/cron');
    const only = project ? this.project(scope, project)?.id : undefined;
    const found = all.filter(
      (job) =>
        same(job.name, name) &&
        scope.projects.some((p) => p.id === job.projectId) &&
        (!only || job.projectId === only),
    );
    return found.length === 1 ? found[0]! : null;
  }

  /** The app of any project can be run and looked at, also one the chat is not about. */
  private withApp(scope: AssistantScope, name: string): { id: string; name: string } | undefined {
    const own = this.project(scope, name);
    return own ?? projectsNamed(scope, name)?.[0];
  }

  /** "both", or two names in one step, for the apps of projects in the chat of one of them. */
  private apps(draft: DraftAction, scope: AssistantScope, before: readonly AssistantAction[]): DraftAction[] {
    if (!APP_ACTIONS.has(draft.do)) return [draft];
    const grouped = before.findLast((a) => a.id === 'create_group' || a.id === 'add_to_group');
    const all = same(draft.project, ALL_PROJECTS) || same(draft.project, grouped?.group?.name ?? '');
    const ids =
      all && !scope.group
        ? (grouped?.projects?.map((p) => p.id) ?? ownGroup(scope)?.projects ?? [])
        : /[,;]/.test(draft.project)
          ? (projectsNamed(scope, draft.project)?.map((p) => p.id) ?? [])
          : [];
    return ids.length > 0 ? ids.map((project) => ({ ...draft, project })) : [draft];
  }

  /** A step for every project of the chat's group, one for each it can be done in. */
  private inGroup(
    draft: DraftAction,
    scope: AssistantScope,
    leftOut: Map<string, string>,
  ): (DraftAction & { each?: boolean })[] | string {
    const all = same(draft.project, ALL_PROJECTS) || same(draft.project, scope.group?.name ?? '');
    const id = AssistantActionId.safeParse(draft.do);
    if (!scope.group || !all || !id.success) return [draft];
    if (ACTIONS[id.data].on === 'group')
      return id.data === 'leave_group'
        ? [{ ...draft, project: scope.projects.map((p) => p.id).join(',') }]
        : [draft];
    if (ACTIONS[id.data].on !== 'project') return [{ ...draft, project: '' }];
    // What is gone for good is named one by one.
    if (id.data === 'delete_project') return 'Name each project that should be deleted.';
    const remote = id.data === 'push' || id.data === 'pull';
    const able = scope.projects.filter((p) => !remote || p.connected);
    for (const p of scope.projects)
      if (!able.includes(p)) leftOut.set(p.name, 'No Git server is connected there.');
    return able.length > 0
      ? able.map((p) => ({ ...draft, project: p.id, each: true }))
      : 'No project of this group is connected to a Git server.';
  }

  /** The steps of a card, or what was wrong with them, for the model to put right. */
  async read(
    drafts: readonly DraftAction[],
    scope: AssistantScope,
    /** The project the chat is about; null in one about several. */
    chatId: string | null,
  ): Promise<{ actions: AssistantAction[]; leftOut?: string } | string> {
    if (drafts.length > ASSISTANT_ACTIONS_MAX) return 'It proposed too many steps at once.';
    const out: AssistantAction[] = [];
    const leftOut = new Map<string, string>();
    let already = '';
    const steps: (DraftAction & { each?: boolean })[] = [];
    for (const draft of drafts) {
      const each = this.inGroup(draft, scope, leftOut);
      if (typeof each === 'string') return each;
      steps.push(...each);
    }
    if (steps.length > ASSISTANT_GROUP_ENTRIES_MAX) return 'It proposed too many steps at once.';
    const queue = [...steps];
    for (let draft = queue.shift(); draft; draft = queue.shift()) {
      const [first, ...more] = this.apps(draft, scope, out);
      draft = first!;
      queue.unshift(...more);
      const id = AssistantActionId.safeParse(draft.do);
      if (!id.success) return 'It proposed a step that Emberline does not know.';
      const { on } = ACTIONS[id.data];
      const action: AssistantAction = {
        id: id.data,
        state: 'open',
        error: null,
        projectId: null,
        task: null,
        schedule: null,
        fields: {},
      };
      if (on === 'project') {
        const project = APP_ACTIONS.has(action.id)
          ? this.withApp(scope, draft.project)
          : this.project(scope, draft.project);
        if (!project) return 'It named a project that this chat is not about.';
        action.projectId = project.id;
        // The card still says which one it was when it is gone.
        if (action.id === 'delete_project') action.fields.name = project.name;
      }
      if (on === 'task') {
        const task = this.task(scope, draft);
        if (typeof task === 'string') return task;
        action.projectId = task.projectId;
        action.task = { id: task.id, key: task.key, title: task.title, runId: this.latestRun(task.id) };
      }
      if (on === 'schedule') {
        const job = await this.schedule(scope, draft);
        if (!job) return 'It named a schedule that does not exist.';
        action.projectId = job.projectId;
        action.schedule = { id: job.id, name: job.name };
      }
      if (on === 'group') {
        const wrong = readGroupStep(action, draft, scope, out);
        if (wrong === ALREADY_THERE && steps.length > 1) {
          already = wrong;
          continue;
        }
        if (wrong) return wrong;
      }
      const missing = this.fill(action, draft);
      if (missing) return missing;
      if (action.id === 'run_in_docker')
        try {
          action.fields.step = (await this.dockerPlan(action.projectId!)).step;
        } catch (error) {
          if (!draft.each) return plainReason(error);
          leftOut.set(this.withApp(scope, draft.project)!.name, plainReason(error));
          continue;
        }
      if (action.id === 'delete_project' && chatId !== null)
        return 'A project is deleted from the chat about all projects, because its own chat goes with it.';
      out.push(action);
    }
    if (out.length === 0)
      return [...leftOut.values()][0] ?? (already || 'It proposed a step that Emberline does not know.');
    const note = [already, leftOut.size > 0 ? leftOutText(leftOut) : ''].filter(Boolean).join('\n');
    return { actions: out, ...(note ? { leftOut: note } : {}) };
  }

  /** Fills in the fields; a text when one is missing. */
  private fill({ id, fields }: AssistantAction, draft: DraftAction): string | null {
    const words = clipText(clean(draft.text).trim(), 8_000);
    const name = oneLine(draft.name, 200);
    switch (id) {
      case 'run_app':
      case 'run_in_docker': {
        const path = appPath(draft.path);
        if (path) fields.path = path;
        return null;
      }
      case 'tell_agent':
        if (!words) return 'It proposed a step without saying what to do.';
        fields.text = words;
        return null;
      case 'change_task': {
        const status = draft.value.toLowerCase();
        if (name) fields.title = name;
        if (words) fields.text = words;
        if (['backlog', 'ready', 'done'].includes(status)) fields.status = status;
        if (draft.labels) {
          const wanted = /^(none|-)$/i.test(draft.labels)
            ? []
            : draft.labels.split(',').filter((l) => l.trim());
          const labels = TicketLabels.safeParse(wanted);
          if (!labels.success) return 'It proposed labels that a task cannot have.';
          // An empty text takes all of them away.
          fields.labels = labels.data.join(', ');
        }
        return Object.keys(fields).length > 0 ? null : 'It proposed a step without saying what to do.';
      }
      case 'add_schedule':
        if (!name || !words || draft.value.split(/\s+/).length !== 5)
          return 'It proposed a schedule without its name, its time or what to do.';
        Object.assign(fields, { name, text: words, cron: draft.value.split(/\s+/).join(' ') });
        return null;
      case 'analyze': {
        const topics = draft.value
          .toLowerCase()
          .split(/[\s,;]+/)
          .filter((topic) => topic && topic !== 'all' && topic !== 'everything');
        if (!topics.every((topic) => AnalysisTopic.safeParse(topic).success))
          return 'It proposed an analysis of something that Emberline does not look for.';
        if (topics.length > 0) fields.topics = [...new Set(topics)].join(',');
        return null;
      }
      case 'switch_schedule':
        if (!['on', 'off'].includes(draft.value.toLowerCase()))
          return 'It proposed a step without saying what to do.';
        fields.on = draft.value.toLowerCase();
        return null;
      default:
        return null;
    }
  }

  /** What the preview opens of the app, when the card names it. */
  private async openFirst(projectId: string, path: string | undefined): Promise<void> {
    if (path) await this.s.call('POST', `/api/projects/${projectId}/preview/page`, { path });
  }

  /**
   * Smaller models make a plain task of "dockerize it", after which the app would not start. True when
   * both the person and every task speak of Docker, and the project has no files for it yet; `plain` when
   * the person said nothing that such a step would leave out.
   */
  async meantDocker(proposal: AssistantProposal, asked: string): Promise<false | 'plain' | 'maybe'> {
    if (proposal.kind !== 'tasks' || proposal.newProject || !DOCKER.test(asked)) return false;
    const work = proposal.tasks.filter((task) => task.kind === 'task');
    if (work.length === 0 || !work.every((task) => DOCKER.test(task.title))) return false;
    const plan = await this.dockerPlan(proposal.projectId).catch(() => null);
    if (plan?.step !== 'files') return false;
    const { push, deploy, review } = proposal;
    return PLAIN_DOCKER.test(asked.trim()) && !push && !deploy && !review ? 'plain' : 'maybe';
  }

  private dockerPlan(projectId: string) {
    const { db, runs, call } = this.s;
    const { path } = db
      .select({ path: projects.path })
      .from(projects)
      .where(eq(projects.id, projectId))
      .get()!;
    return planDocker({ db, docker: runs.docker, call }, { id: projectId, path });
  }

  /** Null when it is there to start; else what an agent has to do first. */
  private async runInDocker({ projectId, fields }: AssistantAction): Promise<AssistantTask | null> {
    const plan = await this.dockerPlan(projectId!);
    if (plan.step !== 'files') {
      fields.step = plan.step;
      await this.openFirst(projectId!, fields.path);
      await startInDocker(this.s.call, projectId!, plan);
      return null;
    }
    if (fields.again) throw conflict('The files for Docker are not in main, so the app was not started.');
    if (fields.step !== 'files') {
      // The person agreed to a start, not to an agent's work.
      fields.step = 'files';
      throw conflict('The files for Docker are gone or incomplete. An agent has to write them first.');
    }
    return dockerFilesTask(null, getFactorySettings(this.s.db).language);
  }

  /**
   * The person's press on one step. Throws with the reason when it cannot be done; answers with a task
   * when an agent has to do that first.
   */
  async apply(action: AssistantAction, timeZone: string | null): Promise<AssistantTask | void> {
    const { call } = this.s;
    const { projectId, fields } = action;
    if (projectId !== null && !this.exists(projectId)) throw conflict(PROJECT_GONE, 'proposal_gone');
    const project = `/api/projects/${projectId}`;
    const ticket = `/api/tickets/${action.task?.id}`;
    const job = `/api/cron/${action.schedule?.id}`;
    const run = () => {
      const { id, runId } = action.task!;
      const found = this.s.runs.latestRunForTicket(id);
      if (!found) throw conflict('No agent has worked on this task yet.');
      // The yes was for the work the card was about, not for what another agent did since.
      if (runId !== undefined && found.id !== runId)
        throw conflict(
          'Another agent has worked on this task since this was proposed. Look at the task, then ask the assistant again.',
        );
      return found;
    };
    switch (action.id) {
      case 'run_app': {
        await this.openFirst(projectId!, fields.path);
        const { status } = await call<MainPreviewStatus>('GET', `${project}/preview?app=1`);
        if (status !== 'running' && status !== 'starting')
          await call('POST', `${project}/preview/start`, { app: true });
        return;
      }
      case 'run_in_docker':
        return (await this.runInDocker(action)) ?? undefined;
      case 'stop_app':
        await call('POST', `${project}/preview/stop`);
        return;
      case 'start_task':
        // In the mode the task was saved with: Plan only stays Plan only.
        await call('POST', `${ticket}/start`, {});
        return;
      case 'tell_agent': {
        const { id, status, endedAt } = run();
        const asks = status.kind === 'needs_you' && ['question', 'permission'].includes(status.reason);
        const to = asks ? 'answer' : endedAt ? 'resume' : 'prompt';
        await call('POST', `/api/runs/${id}/${to}`, { text: fields.text });
        return;
      }
      case 'stop_agent':
        await call('POST', `/api/runs/${run().id}/stop`);
        return;
      case 'check_again':
        await call('POST', `/api/runs/${run().id}/run-checks`);
        return;
      case 'merge_task':
        await this.merge(run(), ticket);
        return;
      case 'undo_merge': {
        const url = `/api/runs/${run().id}/merge-undo`;
        const { action: next, head, conflicts } = await call<RunMergeUndo>('GET', url);
        if (next !== 'undo') throw conflict('This merge was undone already.');
        if (conflicts.length > 0)
          throw conflict('Later work changed the same places, so it cannot be undone by itself.');
        await call('POST', url, { action: next, head });
        return;
      }
      case 'change_task':
        await call('PATCH', ticket, {
          ...(fields.title ? { title: fields.title } : {}),
          ...(fields.text ? { body: fields.text } : {}),
          ...(fields.status ? { status: fields.status } : {}),
          ...(fields.labels === undefined ? {} : { labels: fields.labels ? fields.labels.split(', ') : [] }),
        });
        return;
      case 'delete_task':
        await call('DELETE', ticket);
        return;
      case 'push':
        await call('POST', `${project}/repository/push-main`);
        return;
      case 'pull':
        await call('POST', `${project}/git/pull`);
        return;
      case 'analyze': {
        const { automatic, agents, last } = await call<AnalysesView>('GET', `${project}/analyses`);
        const reads = automatic !== null;
        const wanted = AnalysisTopic.options.filter((topic) =>
          // Everything means what can be done now.
          fields.topics ? fields.topics.split(',').includes(topic) : reads || isScanTopic(topic),
        );
        await call('POST', `${project}/analyses`, {
          topics: wanted,
          explain: reads && wanted.some(isScanTopic),
          route: agents.some((a) => a.agent === last?.route?.agent) ? last!.route : null,
          scope: last?.scope,
        } satisfies StartAnalysisBody);
        return;
      }
      case 'add_schedule':
        await call('POST', '/api/cron', {
          projectId,
          name: fields.name,
          cronExpr: fields.cron,
          prompt: fields.text,
          ...(timeZone ? { timeZone } : {}),
        });
        return;
      case 'run_schedule':
        await call('POST', `${job}/trigger`);
        return;
      case 'switch_schedule':
        await call('PATCH', job, { enabled: fields.on === 'on' });
        return;
      case 'delete_schedule':
        await call('DELETE', job);
        return;
      case 'back_up':
        await call('POST', '/api/backups');
        return;
      case 'update_agents':
        await call('POST', '/api/toolchain/update-all');
        return;
      case 'clean_docker':
        await call('POST', '/api/docker/cleanup');
        return;
      case 'delete_project':
        await call('DELETE', project);
        return;
      case 'create_group':
      case 'add_to_group':
      case 'leave_group':
      case 'rename_group':
        await applyGroupStep(this.s.db, call, action);
        return;
    }
  }

  /** As on the run's page: only what may be merged, and the task is closed with it. */
  private async merge(run: Run, ticket: string): Promise<void> {
    if (run.status.kind !== 'ready' && run.status.kind !== 'done')
      throw conflict('The work of this task is not ready to merge. Open the task to see why.');
    const merged = await this.s.call<SyncWorktreeResponse>(
      'POST',
      `/api/projects/${run.projectId}/sync-worktree`,
      { runId: run.id },
    );
    if (!merged.ok) throw conflict(merged.summary);
    if ((await this.s.call<Ticket>('GET', ticket)).status !== 'done')
      await this.s.call('PATCH', ticket, { status: 'done' });
  }

  /** Where a file of the project really is, below its folder; as it was given when it is not there. */
  private async realPath(projectId: string, file: string): Promise<string> {
    const { db } = this.s;
    const folder = db.select().from(projects).where(eq(projects.id, projectId)).get()?.path ?? '';
    try {
      return path.relative(await realpath(folder), await realpath(path.join(folder, file)));
    } catch {
      return file;
    }
  }

  exists(projectId: string): boolean {
    return Boolean(
      this.s.db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get(),
    );
  }

  /** What was found, for the next question to the model. A look that fails says why. */
  async look(drafts: readonly DraftLook[], scope: AssistantScope, host?: string): Promise<string> {
    const parts = await Promise.all(
      drafts.slice(0, LOOKS_MAX).map(async (draft) => {
        const title = [draft.what, draft.project, draft.task, draft.path, draft.text]
          .filter(Boolean)
          .join(' ');
        const found = await this.see(draft, scope, host).catch(
          (error: unknown) => `Not possible: ${plainReason(error)}`,
        );
        const told = maskSecrets(clean(found), knownSecrets(this.s.db)).replaceAll(/<(?=\/?found\b)/gi, '‹');
        return `<found for="${oneLine(title, 200).replaceAll('"', "'")}">\n${clipText(told, LOOK_CHARS)}\n</found>`;
      }),
    );
    return parts.join('\n\n');
  }

  private async see(draft: DraftLook, scope: AssistantScope, host?: string): Promise<string> {
    const { call, runs } = this.s;
    const what = draft.what as Look;
    if (!Object.hasOwn(LOOKS, what)) return 'There is nothing of this name to look at.';
    if (what === 'task') return this.seeTask(draft, scope, host);
    if (what === 'changes') return this.seeChanges(draft, scope);
    if (what === 'emberline') return this.seeEmberline();
    if (what === 'usage') return this.seeUsage(this.project(scope, draft.project)?.id);
    if (what === 'docker') {
      const { projects: stacks, disk, error } = await runs.dockerOverview(host);
      // Names of other projects can stand there: only for the chat about all of them.
      const own = stacks.filter((s) => scope.projects.some((p) => p.id === s.projectId));
      return (
        error ??
        JSON.stringify({
          containers: scope.elsewhere?.length ? own : stacks,
          ofOtherProjects: scope.elsewhere?.length ? stacks.length - own.length : 0,
          disk: disk.rows,
        })
      );
    }
    if (what === 'backups') {
      const { backups, nextAt, lastError } = await call<BackupsResponse>('GET', '/api/backups');
      return JSON.stringify({ backups: backups.slice(0, 10), nextAt, lastError });
    }
    if (what === 'search') {
      const { hits } = await call<SearchResponse>('GET', `/api/search?q=${encodeURIComponent(draft.text)}`);
      return (
        hits
          .filter((hit) => scope.projects.some((p) => p.id === hit.projectId))
          .map(
            (hit) =>
              `- ${hit.kind}: ${oneLine(hit.title, 160)}${hit.excerpt ? ` (${oneLine(hit.excerpt, 300)})` : ''}`,
          )
          .join('\n') || 'Nothing was found.'
      );
    }
    const project = what === 'app' ? this.withApp(scope, draft.project) : this.project(scope, draft.project);
    if (!project) throw notFound('It named a project that this chat is not about.');
    const base = `/api/projects/${project.id}`;
    switch (what) {
      case 'app': {
        const previews = runs.mainPreviews;
        const app = await previews.status(project.id, host, true);
        const command = app.command ?? app.detectedCommand;
        const output =
          app.logs ??
          (app.status === 'stopped'
            ? null
            : app.kind === 'compose'
              ? (await runs.dockerProjectLogs(mainPreviewComposeProjectName(project.id)).catch(() => null))
                  ?.logs
              : await previews.output(project.id));
        return [
          appText(app, await previews.age(project.id)),
          ...(command ? [`It is started with: ${oneLine(command, 300)}`] : []),
          ...(output ? [`What it printed last:\n${output}`] : []),
        ].join('\n');
      }
      case 'deploy': {
        const { places, next } = await call<DeployView>('GET', `${base}/deploy`);
        const servers = places.map((place) => serverRow(this.s.db, place.serverId));
        // Where it goes and how Emberline signs in there is never told to a model.
        const hide = (words: string) =>
          [
            ...places.flatMap((place) => [place.checkUrl, place.folder]),
            ...servers.flatMap((server) => [server.host, server.user]),
          ]
            .flatMap((secret) => secret || [])
            .reduce((all, secret) => all.replaceAll(secret, '***'), words);
        const version = (v: { commit: string; subject: string }) =>
          `${v.commit.slice(0, 8)} ${oneLine(v.subject, 160)}`;
        return [
          ...(next ? [`Newest version: ${version(next)}`] : []),
          ...(places.length === 0 ? ['It has no server to deploy to yet.'] : []),
          ...places.flatMap(({ name, live, deployments }, i) => [
            `Its place ${JSON.stringify(oneLine(name, 80))} on the server ${JSON.stringify(oneLine(servers[i]!.name, 80))}:`,
            live
              ? `Live since ${live.finishedAt}: ${version(live)}${next?.commit === live.commit ? ', the newest version' : ''}`
              : 'Nothing of it is live there yet.',
            ...deployments
              .slice(0, 5)
              .map(
                (d) =>
                  `- ${d.createdAt} ${version(d)}: ${d.state}${d.phase ? ` (${d.phase})` : ''}${d.left ? `, on the server now: ${d.left}` : ''}${d.error ? `, why: ${hide(oneLine(d.error, 400))}` : ''}`,
              ),
          ]),
        ].join('\n');
      }
      case 'files': {
        const { entries } = await call<WorkspaceFileListResponse>('GET', `${base}/files`);
        const folder = draft.path.replace(/^\.?\/+|\/+$/g, '');
        return (
          entries
            .filter((e) => e.kind === 'file' && (!folder || e.path.startsWith(`${folder}/`)))
            .slice(0, 300)
            .map((e) => e.path)
            .join('\n') || 'There are no files.'
        );
      }
      case 'file': {
        const file = plainPath(draft.path);
        // Also by the way of a folder that is only a link to another one.
        if (holdsKeys(file) || holdsKeys(await this.realPath(project.id, file)))
          return 'This file can hold passwords or keys, so it is not shown.';
        const { binary, content } = await call<WorkspaceFileContentResponse>(
          'GET',
          `${base}/files/content?path=${encodeURIComponent(file)}`,
        );
        return binary ? 'This file is not text.' : content;
      }
      case 'git': {
        const [status, { commits }] = await Promise.all([
          call<GitPageStatus>('GET', `${base}/git`),
          call<GitCommitsPage>('GET', `${base}/git/commits`),
        ]);
        const { defaultBranch, workingBranch, originUrl, mainCounts, workingCounts, latestTag, sync } =
          status;
        return `${JSON.stringify({ defaultBranch, workingBranch, repository: originUrl, mainCounts, workingCounts, latestTag, sync })}\nLast commits:\n${commits
          .slice(0, 15)
          .map((c) => `- ${c.shortSha} ${c.authoredAt} ${oneLine(c.subject, 160)}`)
          .join('\n')}`;
      }
      case 'analysis': {
        const { analyses } = await call<AnalysesView>('GET', `${base}/analyses`);
        if (!analyses[0]) return 'The project was not analyzed yet.';
        const report = await call<Analysis>('GET', `${base}/analyses/${analyses[0].id}`);
        const shown = report.findings.filter((f) => !f.hidden && !f.falseAlarm);
        return [
          `From ${report.createdAt}, ${report.state}. ${report.steps.map((s) => `${s.topic}: ${s.state}${s.error ? ` (${oneLine(s.error, 200)})` : ''}`).join(', ')}`,
          ...(report.closed ? [`Gone since the one before: ${report.closed}`] : []),
          ...shown.map(
            (f) =>
              `- ${f.fresh === false ? '' : 'new, '}${f.level}, ${f.area}: ${oneLine(f.problem, 300)} ${oneLine(f.fix, 300)}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}${f.task ? ` Task: ${f.task.key}` : ''}`,
          ),
          ...(shown.length === 0 ? ['It found nothing.'] : []),
          ...(report.findings.some((f) => f.hidden && !f.falseAlarm)
            ? [
                `Left as they are by the person: ${report.findings.filter((f) => f.hidden && !f.falseAlarm).length}`,
              ]
            : []),
          ...(report.falseAlarms > 0 ? [`Listed apart as false alarms: ${report.falseAlarms}`] : []),
        ].join('\n');
      }
      case 'schedules': {
        const jobs = await call<ScheduledJob[]>('GET', `/api/cron?projectId=${project.id}`);
        return (
          jobs
            .map(
              (job) =>
                `- ${oneLine(job.name, 200)}: ${job.enabled ? 'on' : 'off'}, ${job.cronExpr} (${job.timeZone}), next ${job.nextRunAt}, last ${job.lastRunAt ?? 'never'}${job.lastError ? `, failed: ${oneLine(job.lastError, 300)}` : ''}. ${oneLine(job.prompt, 300)}`,
            )
            .join('\n') || 'There are none.'
        );
      }
    }
  }

  private async seeTask(draft: DraftLook, scope: AssistantScope, host?: string): Promise<string> {
    const { call, runs } = this.s;
    const task = this.task(scope, draft);
    if (typeof task === 'string') return task;
    const run = runs.latestRunForTicket(task.id);
    const lines = [
      `${task.key}: ${oneLine(task.title, 200)} (${task.status})`,
      clipText(clean(task.body), 1_500),
    ];
    if (!run) return [...lines, 'No agent has worked on it yet.'].join('\n');
    const { status } = run;
    lines.push(
      `Its agent (${run.agent}): ${status.kind}, ${status.reason}${status.detail ? `: ${status.detail}` : ''}`,
    );
    const [recovery, timeline, preview, usage] = await Promise.all([
      call<RunRecovery | null>('GET', `/api/runs/${run.id}/recovery`).catch(() => null),
      call<RunTimeline>('GET', `/api/runs/${run.id}/timeline`).catch(() => null),
      runs.previewStatus(run.id, host).catch(() => null),
      call<TicketUsage>('GET', `/api/tickets/${task.id}/usage`).catch(() => null),
    ]);
    if (recovery) lines.push(`Why it is held: ${recovery.why}`, clipText(recovery.output ?? '', 1_500));
    const last = timeline?.turns.at(-1);
    if (last?.files.length) lines.push(`Files it changed last: ${last.files.slice(0, 30).join(', ')}`);
    if (last?.answer) lines.push(`What it said last:\n${clipText(last.answer, 2_500)}`);
    if (last?.error) lines.push(`Its error: ${last.error}`);
    if (preview?.status === 'running' && preview.url)
      lines.push(`The app as this task changes it runs at ${preview.url}`);
    if (usage && usage.totalTokens > 0)
      lines.push(
        `Tokens it used: ${usage.totalTokens}${usage.costUsd === null ? '' : `, about $${usage.costUsd.toFixed(2)}`}${usage.tokenLimit === null ? '' : `, its limit is ${usage.tokenLimit}`}`,
      );
    return lines.filter(Boolean).join('\n');
  }

  /** The changes as the task's page shows them, or the files of its commit once it is merged. */
  private async seeChanges(draft: DraftLook, scope: AssistantScope): Promise<string> {
    const { call, runs } = this.s;
    const task = this.task(scope, draft);
    if (typeof task === 'string') return task;
    const run = runs.latestRunForTicket(task.id);
    if (!run) return 'No agent has worked on it yet.';
    const only = draft.path.replace(/^\.?\/+/, '');
    const line = (f: { path: string; status: string; additions: number; deletions: number }) =>
      `- ${f.path}: ${f.status}, ${f.additions} lines added, ${f.deletions} removed`;
    const { files } = await runs.diff(run.id);
    if (files.length === 0) {
      const git = `/api/projects/${task.projectId}/git/commits`;
      const { commits } = await call<GitCommitsPage>('GET', git);
      const merged = commits.find((c) => c.ticketId === task.id);
      if (!merged) return 'There are no changes of it now that are not in main.';
      const detail = await call<GitCommitDetail>('GET', `${git}/${merged.sha}`);
      return `Its work is in main, as ${merged.shortSha} of ${merged.authoredAt}. Look at file to see what stands in one now.\n${detail.files.slice(0, 100).map(line).join('\n')}`;
    }
    const wanted = files.filter((f) => !only || f.path === only);
    if (wanted.length === 0) return 'It did not change this file.';
    const patches: string[] = [];
    let chars = 0;
    for (const file of wanted) {
      if (chars > LOOK_CHARS) break;
      if ([file.path, file.oldPath ?? ''].some(holdsKeys)) continue;
      const { binary, patch: tracked, modified } = await runs.fileDiff(run.id, file.path, 'branch');
      if (binary) continue;
      // Git has no diff of a file that was never added.
      const patch = tracked || `+++ ${file.path}\n${modified.replaceAll(/^/gm, '+')}`;
      patches.push(only ? patch : clipText(patch, 2_000));
      chars += patches.at(-1)!.length;
    }
    return [...(only ? [] : files.slice(0, 40).map(line)), ...patches].join('\n');
  }

  private async seeUsage(projectId: string | undefined): Promise<string> {
    const { call } = this.s;
    const [all, project] = await Promise.all([
      call<ClaudeUsageTelemetry>('GET', '/api/factory/claude-usage'),
      projectId ? call<ProjectUsageResponse>('GET', `/api/projects/${projectId}/usage`) : null,
    ]);
    const { fiveHour, sevenDay, antigravityQuota, codexLimits, providerTokens } = all;
    return JSON.stringify({
      claudeLimits: { fiveHour, sevenDay },
      codexLimits,
      antigravityLimits: antigravityQuota,
      tokensOfAgents: Object.fromEntries(
        Object.entries(providerTokens ?? {}).map(([agent, { dailyTokens, weeklyTokens }]) => [
          agent,
          { last24Hours: dailyTokens.totalTokens, last7Days: weeklyTokens.totalTokens },
        ]),
      ),
      ...(project
        ? {
            project: {
              days: project.days,
              runsLast24Hours: project.runsLast24h,
              runsADayAtMost: project.maxAutoRunsPerProjectPerDay,
            },
          }
        : {}),
    });
  }

  private async seeEmberline(): Promise<string> {
    const { call } = this.s;
    const [{ status }, tools, system] = await Promise.all([
      call<UpdatesResponse>('GET', '/api/updates'),
      call<ToolchainStatusResponse>('GET', '/api/toolchain/status').catch(() => null),
      call<SystemStatus>('GET', '/api/system'),
    ]);
    const { docker, disk, runnerProblem, runnerOutdated, opsMissing } = system;
    return JSON.stringify({
      version: status.currentVersion,
      newerVersion: status.release?.version ?? null,
      lookedForUpdatesAt: status.checkedAt,
      updates: status.items
        .filter((item) => item.latest && item.latest !== item.installed)
        .map(({ name, installed, latest }) => ({ name, installed, latest })),
      agents: tools?.tools
        .filter((tool) => tool.installed)
        .map(({ label, version, lastError }) => ({ name: label, version, lastError })),
      sdks: tools?.sdks
        .filter((sdk) => sdk.installed)
        .map(({ label, version }) => ({ name: label, version })),
      docker: { on: docker.enabled, answers: docker.available, error: docker.error },
      diskNearlyFull: disk,
      runnerProblem,
      runnerOutdated,
      opsMissing,
    });
  }
}

/** For a later answer: the step in words, without what a person or agent wrote into it. */
export const actionText = (
  { id, task, schedule, projectId, group, projects }: AssistantAction,
  nameOf: NameOf = () => undefined,
): string => {
  const project = projectId === null ? undefined : nameOf(projectId);
  return [
    id.replaceAll('_', ' '),
    task?.key,
    schedule && JSON.stringify(schedule.name),
    group && JSON.stringify(group.name),
    projects?.map((p) => JSON.stringify(p.name)).join(' and '),
    project && `in ${project}`,
  ]
    .filter(Boolean)
    .join(' ');
};

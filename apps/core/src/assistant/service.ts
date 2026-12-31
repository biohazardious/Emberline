import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  aboutChat,
  type AgentId,
  type AssistantAftermath,
  type AssistantAction,
  type AssistantChatId,
  type AssistantGroupTask,
  type AssistantMessage,
  type AssistantReport,
  type AssistantTask,
  type AssistantView,
  BROWSER_CHECK_BODY,
  BROWSER_CHECK_TITLE,
  browserCheckTitle,
  chatOf,
  chosenAssistantTasks,
  groupChat,
  groupOfChat,
  type MainPreviewStatus,
  type FactoryAttachmentInput,
  HALF_AUTO_ASKS,
  isLocalModel,
  laneCovers,
  laneOf,
  localModelName,
  modelLabel,
  parseLocalModel,
  PROVIDER_REGISTRY,
  type QuotaWindow,
  readyAgents,
  resolveCliModel,
  resolvePersona,
  RUN_STATUS_LABELS,
  selectSmallModel,
  type Route,
  type Run,
  SendAssistantMessageBody,
  type Language,
  StartAssistantProposalBody,
  staysInChat,
  type UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { cancelCommand, type HowToRun } from '../command-exec.js';
import type { Db } from '../db/index.js';
import { readRepositorySettings } from '../db/project-settings.js';
import { assistantMessages, deployments, projectGroups, projects } from '../db/schema.js';
import type { DeploymentRow, DeployService } from '../deploy/service.js';
import { plainReason } from '../disk.js';
import { askLocalModel, projectIsLocalOnly } from '../endpoints/local-only.js';
import { answeringModels, answeringRoute, endpointRow } from '../endpoints/store.js';
import { languageName } from '../i18n.js';
import { conflict, HttpError, PROJECT_GONE } from '../errors.js';
import type { NotificationMessage } from '../notifications/service.js';
import { runStructuredCommand, structuredCommand } from '../factory/rival-critic.js';
import {
  effectiveFactorySettings,
  getFactorySettings,
  getProviderEnvFromSettings,
  routeUsable,
} from '../factory/settings.js';
import { createBlankProject, freeProjectName } from '../factory/blank-project.js';
import type { RepositoryService } from '../repository/service.js';
import { knownSecrets } from '../secrets/known.js';
import { maskSecrets } from '../secrets/patterns.js';
import type { RunService } from '../runs/service.js';
import type { TicketService } from '../tickets/service.js';
import { APP_FIX, appFixTask, DOCKER_FILES, dockerFilesTask } from './app-fix.js';
import { Actions, actionText, type Call, DraftAction } from './actions.js';
import { joinGroup, joinTogether, withContract } from './grouping.js';
import { appFacts, inventsAddress, withoutInvented } from './app-facts.js';
import { askInWords } from './agents.js';
import {
  AssistantFiles,
  decodeFiles,
  type FileContent,
  type KnownFile,
  knownFiles,
  type Picture,
  shownFile,
  type StoredFile,
} from './files.js';
import { inAnotherLanguage, namesALanguage } from './language.js';
import { tasksOf, translationPrompt, withTranslation } from './translate.js';
import {
  ANSWER_SCHEMA,
  type AssistantAnswer,
  buildAssistantPrompt,
  goesToGroup,
  existingTask,
  promptAgain,
  readAssistantAnswer,
  withActions,
} from './prompt.js';
import { assistantScope, chatIsLocalOnly, type NameOf, projectsOfGroup } from './scope.js';
import {
  Changes,
  comesFromElsewhere,
  deletesOld,
  needsNobody,
  type ChangeServices,
  changeText,
} from './changes.js';
import {
  CHECK_HEADING,
  type NextProposal,
  NOTHING,
  pushTargetOf,
  requestChat,
  type RequestRow,
  Requests,
} from './requests.js';
import {
  addUsage,
  assistantView,
  firstRoute,
  readAssistantSettings,
  updateAssistantSettings,
  usageToday,
} from './settings.js';
import { hideTypedSecrets } from './typed-secrets.js';
import { Workers } from './workers.js';

/** A large model thinks for minutes about a big plan. A person can stop it sooner. */
const ANSWER_TIMEOUT_MS = 10 * 60_000;
/** A local model is slower, and may have to be loaded first. */
const LOCAL_TIMEOUT_MS = 15 * 60_000;
/** How often a model may look at something before it answers. */
const LOOK_ROUNDS = 4;
/** Beside the ones that go on, this many of the newest runs are looked at for what waits for the person. */
const RUNS_TOLD_OF = 200;
/** These end with an app that runs. */
const RUNS_APP: ReadonlySet<string> = new Set(['run_app', 'run_in_docker']);
/** An app that was up sooner is seen by the person who waits for it. */
const TELL_AFTER_MS = 20_000;
/** For the model; the task stays when it answers the same again. */
const NOT_A_TASK =
  'When the person wants the project dockerized or run in Docker, leave "tasks" empty and use the action "run_in_docker": it has the missing files written and then starts the app. Answer the same again only when they want something else.';
const INVENTED_ADDRESS: Pick<AssistantAnswer, 'refused' | 'fix'> = {
  refused: 'Its answer had an address of the app that Emberline does not know.',
  fix: 'Write only an address of the app that is given above. When none is given, the app does not run: write no address, no localhost and no placeholder, and say that you can give the full request once it runs.',
};
/** How often a request has what its browser check found fixed without a press: a check can go on finding. */
const FIXES_BY_ITSELF = 2;
/** Messages told again with a new one; older ones are only shown. */
const HISTORY = 8;
/** Messages kept in each chat. */
const KEPT = 200;
/** What Claude Code says of a model that does not exist, or not for this account. */
const MODEL_REFUSED = /issue with the selected model|model\b.*(?:not exist|not found|not available)/i;
/** The files that came with a message, as the prompt names them. */
const attached = (row: Row): string => {
  const files = knownFiles(row.id, row.files);
  return files.length === 0
    ? ''
    : `\n(Attached: ${files.map((file) => `${file.id} ${JSON.stringify(file.name)}`).join(', ')})`;
};

/** Which files the CLI can show its model without a tool. Antigravity and Aider cannot. */
function seesPictures(db: Db, route: Route): { pictures: boolean; documents: boolean } {
  const pictures = isLocalModel(route.model)
    ? answeringRoute(db, route.model)?.model.vision === true
    : ['claude', 'codex', 'copilot'].includes(route.agent);
  return { pictures, documents: route.agent === 'claude' };
}

/** A message with pictures as Claude Code reads it. */
const claudeMessage = (prompt: string, pictures: readonly Picture[]): string =>
  `${JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [
        ...pictures.map(({ mimeType, bytes }) => ({
          type: mimeType === 'application/pdf' ? 'document' : 'image',
          source: { type: 'base64', media_type: mimeType, data: bytes.toString('base64') },
        })),
        { type: 'text', text: prompt },
      ],
    },
  })}\n`;

/** An empty folder in the workspaces: an agent that starts there may read no project (project-confine.ts). */
const FOLDER = '.emberline-assistant';

type Row = typeof assistantMessages.$inferSelect;

interface AssistantServiceEvents {
  /** This chat changed. */
  change: [chat: AssistantChatId];
}

export interface AssistantServiceDeps {
  db: Db;
  tickets: TicketService;
  runs: RunService;
  repository: Pick<RepositoryService, 'pushMainQuietly'>;
  deploy: DeployService;
  /** What the steps on a card go through: Emberline's own API. */
  call: Call;
  /** What a change of a setting goes through. */
  settings: ChangeServices;
  takingOver: (runId: string) => boolean;
  runnerReady: () => boolean;
  /** Pages the person about the end of a request, unless they turned that off. */
  notify?: (occurrence: string, message: NotificationMessage) => void;
  log?: (message: string, error: unknown) => void;
  /** How long to wait before a request is looked at, and before the chat hears of a question. */
  followMs?: { settleMs: number; graceMs: number };
  windows: () => readonly QuotaWindow[];
  installed: (agent: AgentId) => boolean;
  workspacesDir: string;
  dataDir: string;
}

const estimate = (...texts: string[]): number =>
  Math.ceil(texts.reduce((sum, text) => sum + text.length, 0) / 4);

/** An answer that is being waited for. */
interface Waiting {
  /** Of each command that is asked for it, one after the other. */
  execId: string;
  stopped: boolean;
}

/** Who wrote in a chat. */
interface Asker {
  timeZone: string | null;
  /** The name their browser reaches Emberline by: addresses of their apps are told with it. */
  host?: string;
}

/**
 * The built-in assistant: a chat per project, one per group, and one about all projects. Each message is one question
 * to an agent's own CLI, or to a local model. What it proposes stands on a card, and core makes the
 * tasks once the person agrees.
 */
export class AssistantService extends EventEmitter<AssistantServiceEvents> {
  private readonly deciding = new Set<number>();
  /** By message. After a stop and a retry the message has a new one. */
  private readonly waiting = new Map<number, Waiting>();
  /** Answers that failed and could not be stored either, as on a full disk: nobody waits for them. */
  private readonly unsaved = new Map<number, Pick<Row, 'state' | 'text'>>();
  private readonly files: AssistantFiles;
  private readonly workers: Workers;
  private readonly requests: Requests;
  private readonly changes: Changes;
  private readonly actions: Actions;
  /** Per chat, as the browser that wrote there last said it: two people can write at the same time. */
  private readonly askers = new Map<AssistantChatId, Asker>();
  /** For a chat nobody wrote in since the start, such as that of a new project. */
  private lastAsker: Asker = { timeZone: null };

  constructor(private readonly deps: AssistantServiceDeps) {
    super();
    const { db, tickets, runs, repository, deploy, takingOver, runnerReady, log, followMs } = deps;
    this.requests = new Requests({
      db,
      tickets,
      runs,
      repository,
      deploy,
      takingOver,
      runnerReady,
      log,
      ...followMs,
      say: (request, report, next) => this.report(request, report, next),
      changed: (chat) => void this.emit('change', chat),
    });
    this.files = new AssistantFiles(deps.dataDir, path.join(deps.workspacesDir, FOLDER));
    this.actions = new Actions({ db, runs, tickets, call: deps.call });
    this.workers = new Workers(deps.db, deps.installed, deps.windows);
    this.changes = new Changes(deps.settings, this.workers, deps.installed, (projectId, on) =>
      this.requests.mergeSwitched(projectId, on),
    );
    deps.db
      .update(assistantMessages)
      .set({ state: 'failed', text: 'Emberline restarted before the answer came.' })
      .where(eq(assistantMessages.state, 'thinking'))
      .run();
    this.sweepFiles();
    this.files.clearShared();
  }

  /** Follows the requests that were started, also those from before a restart. */
  follow(): void {
    this.requests.start();
    this.deps.deploy.on('change', this.onDeploy);
    this.deps.deploy.on('ended', this.onDeployed);
  }

  stop(): void {
    this.requests.stop();
    this.deps.deploy.off('change', this.onDeploy);
    this.deps.deploy.off('ended', this.onDeployed);
  }

  /** The cards of what is being deployed show how far it is. */
  private readonly onDeploy = (projectId: string): void => {
    const chats = this.deps.db
      .selectDistinct({ projectId: assistantMessages.projectId, groupId: assistantMessages.groupId })
      .from(assistantMessages)
      .innerJoin(deployments, eq(deployments.id, assistantMessages.deploymentId))
      .where(eq(deployments.projectId, projectId))
      .all();
    for (const chat of chats) this.emit('change', chatOf(chat));
  };

  /** It takes minutes, so the person who started it here is told when it is over. */
  private readonly onDeployed = ({ id, projectId, state, error, serverName }: DeploymentRow): void => {
    const { db } = this.deps;
    const asked = db
      .select({ id: assistantMessages.id })
      .from(assistantMessages)
      .where(eq(assistantMessages.deploymentId, id))
      .get();
    const name = asked && db.select().from(projects).where(eq(projects.id, projectId)).get()?.name;
    if (!name) return;
    const live = state === 'live';
    const place = this.deps.deploy.result(id)?.place;
    const where = place && place !== serverName ? `${place} (${serverName})` : serverName;
    this.deps.notify?.(`deployment:${id}`, {
      event: live ? 'run_finished' : 'waiting_input',
      title: live ? `Deployed: ${name}` : `Could not deploy: ${name}`,
      body: error ?? `The new version runs on ${where}.`,
      priority: live ? 'default' : 'high',
      tags: [live ? 'white_check_mark' : 'x', 'emberline'],
      path: `/projects/${encodeURIComponent(projectId)}/git#deploy`,
    });
  };

  /** Its browser check keeps finding problems: the person decides whether that goes on. */
  private fixedOften(request: RequestRow): boolean {
    const { id } = request;
    const found = this.rows(requestChat(request)).filter(
      (m) => m.requestId === id && m.report?.kind === 'problems',
    );
    return found.length > FIXES_BY_ITSELF && found.at(-1)?.decision === 'open';
  }

  /** News of a request, as a message of its chat. */
  private report(request: RequestRow, report: AssistantReport, next: NextProposal | null): void {
    const { db } = this.deps;
    const { projectId, merge, hold, pushTo, deploy, deployPlace } = request;
    const at = deployPlace ? { place: deployPlace } : {};
    const chat = requestChat(request);
    const about = report.ticket?.projectId ?? projectId;
    const row = db
      .insert(assistantMessages)
      .values({
        ...aboutChat(chat),
        role: 'assistant',
        state: 'answered',
        text: reportText(report, this.nameOf(projectId)),
        report: projectId !== null && projectId !== chat ? { ...report, projectId } : report,
        requestId: request.id,
        ...(next && projectId !== null
          ? {
              proposal:
                next === 'deploy'
                  ? { kind: 'deploy' as const, projectId, ...at }
                  : {
                      kind: 'tasks' as const,
                      projectId,
                      tasks: next.tasks,
                      ...(merge ? { merge } : {}),
                      ...(hold ? { review: true } : {}),
                      ...(pushTo ? { push: true } : {}),
                      ...(deploy ? { deploy, ...at } : {}),
                    },
              decision: 'open' as const,
            }
          : {}),
        localOnly: about !== null && projectIsLocalOnly(db, about),
        createdAt: new Date(),
      })
      .returning()
      .get();
    // Once the transaction it is called in has ended.
    if (next && !this.fixedOften(request))
      setImmediate(() => void this.startByItself(row).catch(() => undefined));
    if (report.kind === 'done') this.goOnWithApp(request);
    this.emit('change', chat);
    if (report.kind !== 'done' && report.kind !== 'push_failed' && report.kind !== 'not_started') return;
    const name = this.nameOf(projectId);
    // One yes for several projects of a group: the phone hears of the end once, when all are done.
    const group = report.kind === 'done' ? this.groupStarted(request) : null;
    if (group?.others.some((id) => this.requests.row(id)?.state === 'open')) return;
    const title = {
      done: group
        ? `Done: your request for ${group.name}`
        : name
          ? `Done: your request for ${name}`
          : 'Done: your request for a group of projects',
      push_failed: `Merged but not pushed: ${name}`,
      not_started: `A task could not start: ${name}`,
    }[report.kind];
    this.deps.notify?.(`assistant-request:${request.id}:${report.kind}:${request.ticketIds.length}`, {
      event: report.kind === 'done' ? 'run_finished' : 'waiting_input',
      title,
      body:
        report.detail ??
        (report.deploy === 'ask'
          ? readAssistantSettings(db).mode === 'full_auto'
            ? 'All of its tasks are done. It is being deployed now.'
            : 'All of its tasks are done. The deploy waits for your yes.'
          : 'All of its tasks are done.'),
      priority: report.kind === 'done' ? 'default' : 'high',
      tags: [report.kind === 'done' ? 'white_check_mark' : 'x', 'emberline'],
      path: group
        ? `/groups/${encodeURIComponent(group.id)}`
        : projectId
          ? `/projects/${encodeURIComponent(projectId)}/tasks`
          : '/',
    });
  }

  private nameOf(projectId: string | null): string | undefined {
    return projectId === null
      ? undefined
      : this.deps.db.select().from(projects).where(eq(projects.id, projectId)).get()?.name;
  }

  /** The group whose card started this request together with others. */
  private groupStarted({
    id,
    chatGroupId,
  }: RequestRow): { id: string; name: string; others: number[] } | null {
    if (chatGroupId === null) return null;
    const card = this.rows(groupChat(chatGroupId)).find((row) => row.requestIds?.includes(id));
    const group = this.deps.db.select().from(projectGroups).where(eq(projectGroups.id, chatGroupId)).get();
    return card && group
      ? { id: group.id, name: group.name, others: card.requestIds!.filter((other) => other !== id) }
      : null;
  }

  /** A project was deleted: the files of its chat go, and cards about it in the chat about all say so. */
  projectDeleted(): void {
    this.sweepFiles();
    this.emit('change', null);
    for (const { id } of this.deps.db.select({ id: projectGroups.id }).from(projectGroups).all())
      this.emit('change', groupChat(id));
  }

  /** The same for a group; its projects and their chats stay. */
  groupDeleted(): void {
    this.projectDeleted();
  }

  /** Removes the files of messages that are gone, also with their project. */
  private sweepFiles(): void {
    const kept = this.deps.db
      .select({ id: assistantMessages.id })
      .from(assistantMessages)
      .where(isNotNull(assistantMessages.files))
      .all();
    this.files.sweep(new Set(kept.map((row) => row.id)));
  }

  view(): AssistantView {
    const { db, installed } = this.deps;
    const latest = db
      .select({
        projectId: assistantMessages.projectId,
        groupId: assistantMessages.groupId,
        id: assistantMessages.id,
        state: assistantMessages.state,
      })
      .from(assistantMessages)
      // Whoever pressed is in the new project's chat already: that is no news from the old one.
      .where(sql`json_extract(${assistantMessages.report}, '$.kind') IS NOT 'moved'`)
      .orderBy(desc(assistantMessages.id))
      .limit(1)
      .get();
    if (!latest) return assistantView(db, installed, null);
    const { groupId, state, ...rest } = latest;
    return assistantView(db, installed, {
      ...rest,
      ...(groupId ? { groupId } : {}),
      ...(state === 'thinking' ? { thinking: true } : {}),
    });
  }

  update(patch: UpdateAssistantSettingsBody): AssistantView {
    updateAssistantSettings(this.deps.db, patch);
    return this.view();
  }

  /** `last`: only this many, the newest. */
  messages(chat: AssistantChatId, last?: number): AssistantMessage[] {
    const rows = this.rows(chat);
    return (last ? rows.slice(-last) : rows).map((row) => this.shown(row, rows));
  }

  /** Stores the message and answers in the background: the person may close the page meanwhile. */
  send(
    body: SendAssistantMessageBody,
    host?: string,
    /** Before anyone is asked: the id of the stored question. */
    stored?: (questionId: number) => void,
  ): AssistantMessage[] {
    const { db } = this.deps;
    const { projectId, groupId, text: typed, files = [], timeZone } = SendAssistantMessageBody.parse(body);
    const chat = chatOf({ projectId, groupId });
    if (projectId !== null && !db.select().from(projects).where(eq(projects.id, projectId)).get())
      throw new HttpError(404, 'not_found', 'project not found');
    if (groupId) {
      if (!db.select().from(projectGroups).where(eq(projectGroups.id, groupId)).get())
        throw new HttpError(404, 'not_found', GONE.group);
      if (projectsOfGroup(db, groupId).length === 0)
        throw conflict('This group has no projects yet. Add some on its page first.', 'group_empty');
    }
    if (!readAssistantSettings(db).enabled)
      throw conflict('The assistant is off. Turn it on in Settings.', 'assistant_off');
    const before = this.rows(chat);
    if (before.some((row) => row.state === 'thinking'))
      throw conflict('The assistant still answers your last message.', 'assistant_busy');
    const decoded = decodeFiles(files);
    this.asks(chat, { timeZone: timeZone ?? this.asker(chat).timeZone, host });
    // A password or key goes into the field of a card, never into a chat that is kept and told to a model.
    const text = hideTypedSecrets(typed, knownSecrets(db));
    const createdAt = new Date();
    let questionId = 0;
    const answer = db.transaction((tx) => {
      const add = (row: Pick<Row, 'role' | 'state' | 'text'> & Partial<Row>) =>
        tx
          .insert(assistantMessages)
          .values({ ...aboutChat(chat), createdAt, ...row })
          .returning()
          .get();
      const kept = decoded.map(({ name, mimeType, sizeBytes, view }) => ({
        name,
        mimeType,
        sizeBytes,
        view,
      }));
      const { id } = add({
        role: 'person',
        state: 'answered',
        text,
        ...(kept.length > 0 ? { files: kept } : {}),
      });
      questionId = id;
      this.files.store(id, decoded);
      const old = before.slice(0, Math.max(0, before.length + 2 - KEPT)).map((row) => row.id);
      if (old.length > 0) tx.delete(assistantMessages).where(inArray(assistantMessages.id, old)).run();
      return add({ role: 'assistant', state: 'thinking', text: '' });
    });
    this.sweepFiles();
    stored?.(questionId);
    this.emit('change', chat);
    void this.answer(answer);
    return this.messages(chat);
  }

  /** Asks again for an answer that failed. */
  retry(id: number, host?: string): AssistantMessage {
    const row = this.row(id);
    if (row.state !== 'failed' || this.rows(chatOf(row)).findLast((m) => !m.report)?.id !== id)
      throw conflict('Only the last answer can be asked for again.', 'assistant_no_retry');
    if (!readAssistantSettings(this.deps.db).enabled)
      throw conflict('The assistant is off. Turn it on in Settings.', 'assistant_off');
    this.asks(chatOf(row), { ...this.asker(chatOf(row)), host });
    const next = this.change(row, { state: 'thinking', text: '' });
    void this.answer(next);
    return this.shown(next);
  }

  /** Stops waiting for an answer, whatever still comes of it. */
  stopAnswer(id: number): AssistantMessage {
    const row = this.row(id);
    const waiting = this.waiting.get(id);
    // It came in the meantime.
    if (row.state !== 'thinking' || !waiting) return this.shown(row);
    waiting.stopped = true;
    this.waiting.delete(id);
    void cancelCommand(waiting.execId);
    return this.shown(this.change(row, { state: 'failed', text: 'You stopped this answer.' }));
  }

  private asker(chat: AssistantChatId): Asker {
    return this.askers.get(chat) ?? this.lastAsker;
  }

  private asks(chat: AssistantChatId, asker: Asker): void {
    this.askers.set(chat, asker);
    this.lastAsker = asker;
  }

  /** Empties a chat; the tasks made in it stay. */
  clear(chat: AssistantChatId): void {
    if (this.rows(chat).some((row) => row.state === 'thinking' || this.deciding.has(row.id)))
      throw conflict('The assistant still answers your last message.', 'assistant_busy');
    this.deps.db.delete(assistantMessages).where(inChat(chat)).run();
    this.sweepFiles();
    this.emit('change', chat);
  }

  /** Takes a message of the person back, with the talk after it. What was started from there on stays. */
  goBack(id: number): AssistantMessage[] {
    const message = this.row(id);
    if (message.role !== 'person')
      throw conflict('Go back to one of your own messages.', 'assistant_not_yours');
    const chat = chatOf(message);
    const after = this.rows(chat).filter((row) => row.id >= id);
    if (after.some((row) => row.state === 'thinking' || this.deciding.has(row.id)))
      throw conflict('The assistant still answers your last message.', 'assistant_busy');
    const talk = after.filter((row) => !staysInChat(row)).map((row) => row.id);
    this.deps.db.delete(assistantMessages).where(inArray(assistantMessages.id, talk)).run();
    this.sweepFiles();
    this.emit('change', chat);
    return this.messages(chat);
  }

  dismiss(id: number): AssistantMessage {
    return this.shown(this.change(this.open(id), { decision: 'dismissed' }));
  }

  /** The person takes the yes back. What runs goes on, and waits for a review if the project asks for one. */
  stopRequest(id: number): AssistantMessage {
    const row = this.row(id);
    const ids = row.requestIds ?? (row.requestId === null ? [] : [row.requestId]);
    if (ids.length === 0) throw conflict('This request is not followed any more.', 'request_closed');
    for (const id of ids) this.requests.end(id);
    this.emit('change', chatOf(row));
    return this.shown(row);
  }

  /** The person's yes. */
  async start(id: number, input: StartAssistantProposalBody = {}): Promise<AssistantMessage> {
    const body = StartAssistantProposalBody.parse(input);
    const row = this.open(id);
    const proposal = row.proposal!;
    const gone = this.goneOf(row);
    if (gone) throw conflict(GONE[gone], 'proposal_gone');
    this.deciding.add(id);
    try {
      if (proposal.kind === 'group_plan') {
        const { ticket, startError } = await this.deps.tickets.createGroupPlan(proposal.groupId, {
          prompt: proposal.request,
          attachments: this.attachments(row, proposal.files),
        });
        const request = this.requests.add({
          ...this.requestChatOf(row),
          projectId: null,
          ticketIds: [ticket.id],
          merge: false,
          hold: false,
          pushTo: null,
          deploy: false,
          deployPlace: null,
        });
        return this.shown(
          this.change(row, {
            decision: 'started',
            ticketIds: [ticket.id],
            startError,
            requestId: request.id,
          }),
        );
      }
      if (proposal.kind === 'settings') return await this.applyChanges(row, proposal, body);
      if (proposal.kind === 'actions')
        return await this.applyActions(row, proposal.actions, body.timeZone ?? null);
      if (proposal.kind === 'group_chat') return this.askInGroup(row, proposal);
      if (proposal.kind === 'group_tasks') return await this.startInGroup(row, proposal, body);
      if (proposal.kind === 'deploy') {
        if (!body.seen)
          throw conflict('Look at what is deployed first, then say yes to it.', 'assistant_deploy_unseen');
        await this.deps.deploy.deploy(proposal.projectId, body.seen, (deploymentId) => {
          this.change(row, { decision: 'started', deploymentId, startError: null });
        });
        return this.shown(this.row(id));
      }
      const tasks = (body.tasks ? this.edited(proposal.tasks, body.tasks) : proposal.tasks).map((task) => ({
        ...task,
        // A persona that was deleted since has a stand-in.
        persona: resolvePersona(task.persona),
      }));
      for (const { persona, route: named } of tasks) {
        // It was ready when it was proposed; a look now, because the person may say yes days later.
        const now = named && this.workers.named(proposal.projectId, persona, named.agent, named.model);
        if (typeof now === 'string') throw conflict(now, 'assistant_agent_not_ready');
      }
      const { report } = row;
      const check = report?.kind === 'problems' ? report.ticket : null;
      // Someone sent the check back to its agent, or closed it.
      if (check && this.deps.runs.latestRunForTicket(check.id)?.status.kind !== 'needs_you')
        throw conflict('Someone takes care of these problems already.', 'assistant_fix_outdated');
      const pushTo = body.push ? pushTargetOf(this.deps.db, proposal.projectId) : null;
      if (body.push && !pushTo)
        throw conflict('Connect a repository first, or start without the push.', 'no_remote');
      if (body.deploy && this.deps.deploy.places(proposal.projectId).length === 0)
        throw conflict('Choose a server for this project first.', 'deploy_no_target');
      const merge = body.merge ?? (proposal.review ? false : undefined);
      const yes = {
        merge: merge === true,
        hold: merge === false,
        pushTo,
        deploy: body.deploy === true,
        deployPlace: proposal.place ?? null,
      };
      // Not before all of the above: what is refused leaves no project behind.
      const newProject = proposal.newProject && (await this.createProject(row, proposal, body.projectName));
      // The chat of a group is about its new project too.
      const moves = newProject !== undefined && row.groupId === null;
      if (merge !== undefined && body.mergeFor && body.mergeFor !== 'request')
        this.changes.setMerge(body.mergeFor === 'all' ? null : proposal.projectId, merge);
      let requestId = 0;
      const { ticketIds, problems } = await this.deps.tickets.startInOrder(
        tasks.map((task) => this.toStart(row, { ...task, projectId: proposal.projectId })),
        (made) => {
          const going = row.requestId === null ? undefined : this.requests.row(row.requestId);
          const request =
            going?.state === 'open'
              ? this.requests.extend(going.id, made, yes)
              : this.requests.add({
                  ...this.requestChatOf(row),
                  ...(moves ? { chatId: proposal.projectId } : {}),
                  projectId: proposal.projectId,
                  ticketIds: made,
                  ...yes,
                });
          requestId = request.id;
          this.change(row, {
            decision: 'started',
            proposal: { ...proposal, tasks, ...(newProject ? { newProject } : {}) },
            ticketIds: made,
            startError: null,
            requestId,
          });
          if (moves) this.moveTalk(row, { projectId: proposal.projectId, name: newProject.name });
        },
      );
      const startError = problems.get(proposal.projectId) ?? null;
      if (startError) this.requests.startFailed(requestId, startError);
      const next = tasks.findIndex((task) => task.kind === 'browser_check');
      if (check && next >= 0) this.deps.tickets.replaceCheck(check.id, ticketIds[next]!);
      return this.shown(startError ? this.change(row, { startError }) : this.row(id));
    } finally {
      this.deciding.delete(id);
    }
  }

  /** Asks the person's question again in the chat of the group, which can act in all its projects. */
  private askInGroup(row: Row, proposal: Extract<NonNullable<Row['proposal']>, { kind: 'group_chat' }>) {
    const { projectId } = row;
    const question = this.rows(chatOf(row)).findLast((m) => m.role === 'person' && m.id < row.id);
    if (!question || projectId === null)
      throw conflict('This proposal is not open any more.', 'proposal_closed');
    const base64 = (file: KnownFile, part: 'original' | 'view') =>
      this.files.read(file, part)?.toString('base64') ?? null;
    const files = this.filesOf([question]).flatMap((file) => {
      const dataBase64 = file.gone ? null : base64(file, 'original');
      const view = file.view && base64(file, 'view');
      return dataBase64
        ? [
            {
              file: { name: file.name, mimeType: file.mimeType, dataBase64 },
              view: file.view && view ? { mimeType: file.view, dataBase64: view } : null,
            },
          ]
        : [];
    });
    const { host, timeZone } = this.asker(chatOf(row));
    this.send(
      {
        projectId: null,
        groupId: proposal.groupId,
        text: question.text,
        files,
        ...(timeZone ? { timeZone } : {}),
      },
      host,
      (messageId) =>
        this.change(row, {
          decision: 'started',
          startError: null,
          proposal: { ...proposal, messageId },
        }),
    );
    return this.shown(this.row(row.id));
  }

  /** What was said in the chat of a project before its question went on in the chat of the group. */
  private saidBefore(groupId: string): Map<number, Row[]> {
    const before = new Map<number, Row[]>();
    for (const projectId of projectsOfGroup(this.deps.db, groupId)) {
      const rows = this.rows(projectId);
      for (const [i, { proposal }] of rows.entries())
        if (proposal?.kind === 'group_chat' && proposal.groupId === groupId && proposal.messageId)
          before.set(
            proposal.messageId,
            // Without the question itself, and without files, which belong to that chat.
            rows
              .slice(Math.max(0, i - 1 - SAID_BEFORE), Math.max(0, i - 1))
              .map((m) => ({ ...m, files: null })),
          );
    }
    return before;
  }

  private requestChatOf(row: Row): Pick<RequestRow, 'chatId' | 'chatGroupId'> {
    return { chatId: row.projectId, chatGroupId: row.groupId };
  }

  /** A task of a card as its board gets it. */
  private toStart(row: Row, task: AssistantGroupTask) {
    const { language } = getFactorySettings(this.deps.db);
    const check = task.kind === 'browser_check';
    return {
      ...task,
      title: check ? browserCheckTitle(language) : task.title,
      body: check
        ? checkBody(task.body)
        : row.proposal?.kind === 'group_tasks' && row.proposal.newProjects
          ? withContract(task.body, task.projectId, row.proposal.newProjects)
          : task.body,
      attachments: this.attachments(row, task.files),
    };
  }

  /** The tasks of a card about a group whose projects are still in it. */
  private stillInGroup({ groupId, tasks, newProjects }: GroupTasks): AssistantGroupTask[] {
    // Before the yes the new ones are nowhere yet, and the group can be there already.
    const members = new Set([
      ...projectsOfGroup(this.deps.db, groupId || (newProjects?.id ?? '')),
      ...(groupId ? [] : (newProjects?.made ?? []).map((p) => p.id)),
    ]);
    return chosenAssistantTasks(
      tasks,
      new Set(tasks.filter((task) => members.has(task.projectId)).map((task) => task.id)),
    );
  }

  /** One yes for tasks in several projects of a group. Each project is followed for itself from here on. */
  private async startInGroup(
    row: Row,
    proposal: GroupTasks,
    body: StartAssistantProposalBody,
  ): Promise<AssistantMessage> {
    const { db, deploy } = this.deps;
    const there = this.stillInGroup(proposal);
    const tasks = (body.tasks ? this.edited(there, body.tasks) : there).map((task) => ({
      ...task,
      persona: resolvePersona(task.persona),
    }));
    for (const { projectId, persona, route: named } of tasks) {
      const now = named && this.workers.named(projectId, persona, named.agent, named.model);
      if (typeof now === 'string') throw conflict(now, 'assistant_agent_not_ready');
    }
    const projectIds = [...new Set(tasks.map((task) => task.projectId))];
    const pushTo = new Map(projectIds.map((id) => [id, body.push ? pushTargetOf(db, id) : null]));
    if (body.push && ![...pushTo.values()].some(Boolean))
      throw conflict('Connect a repository first, or start without the push.', 'no_remote');
    const deployIn = (body.deployIn ?? []).filter((id) => projectIds.includes(id));
    if (deployIn.some((id) => deploy.places(id).length === 0))
      throw conflict('Choose a server for this project first.', 'deploy_no_target');
    const merge = body.merge ?? (proposal.review ? false : undefined);
    // Not before all of the above: what is refused leaves no project behind.
    const made = proposal.newProjects
      ? await this.createTogether(row, { ...proposal, tasks }, projectIds)
      : proposal;
    const moves = proposal.newProjects !== undefined && row.groupId !== made.groupId;
    if (merge !== undefined && body.mergeFor && body.mergeFor !== 'request')
      for (const id of body.mergeFor === 'all' ? [null] : projectIds) this.changes.setMerge(id, merge);
    const requests = new Map<string, number>();
    const { problems } = await this.deps.tickets.startInOrder(
      tasks.map((task) => this.toStart(row, task)),
      (ids) => {
        for (const projectId of projectIds) {
          const { id } = this.requests.add({
            ...(moves ? { chatId: null, chatGroupId: made.groupId } : this.requestChatOf(row)),
            projectId,
            ticketIds: ids.filter((_, i) => tasks[i]!.projectId === projectId),
            merge: merge === true,
            hold: merge === false,
            pushTo: pushTo.get(projectId) ?? null,
            deploy: deployIn.includes(projectId),
            deployPlace: proposal.place ?? null,
          });
          requests.set(projectId, id);
        }
        this.change(row, {
          decision: 'started',
          proposal: { ...made, tasks },
          ticketIds: ids,
          startError: null,
          requestIds: [...requests.values()],
        });
        if (moves) this.moveTalk(row, { groupId: made.groupId, name: made.newProjects!.name });
      },
    );
    for (const [projectId, problem] of problems) this.requests.startFailed(requests.get(projectId)!, problem);
    const startError = [...problems]
      .map(([projectId, problem]) => `Could not start in ${this.nameOf(projectId)}: ${problem}`)
      .join('\n');
    return this.shown(startError ? this.change(row, { startError }) : this.row(row.id));
  }

  /** Makes the new projects of a card and their group; those that are there from an earlier press are taken. */
  private async createTogether(
    row: Row,
    proposal: GroupTasks,
    projectIds: readonly string[],
  ): Promise<GroupTasks> {
    const { db, workspacesDir, call } = this.deps;
    const wanted = proposal.newProjects!;
    // One whose tasks were all left out is not made.
    const made = wanted.made
      .filter((p) => p.created || projectIds.includes(p.id))
      .map((p, _, all) => ({
        ...p,
        uses: p.uses.filter((id) => all.some((x) => x.id === id) || !wanted.made.some((x) => x.id === id)),
      }));
    let now: GroupTasks = proposal;
    const save = (patch: Partial<GroupTasks> = {}) => {
      now = { ...now, newProjects: { ...wanted, made: [...made] }, ...patch };
      this.change(row, { proposal: now });
    };
    for (const [i, project] of made.entries()) {
      if (project.created) continue;
      // It can be there without the card knowing, when Emberline stopped in between.
      const name = this.nameOf(project.id) ?? freeProjectName(db, workspacesDir, project.name);
      if (!this.nameOf(project.id)) await createBlankProject(db, workspacesDir, { ...project, name });
      made[i] = { ...project, name, created: true };
      save();
    }
    // Before their first tasks start, which are told of the other projects of the group.
    save({ groupId: await joinTogether(db, call, { ...wanted, made }) });
    return now;
  }

  /** The talk that led to a new project goes on in the chat of that project; the old one says where. */
  private moveTalk(card: Row, movedTo: NonNullable<AssistantReport['movedTo']>): void {
    const { db } = this.deps;
    const rows = this.rows(chatOf(card));
    const files = handedOn(card);
    for (const row of talkBefore(rows, card.id, files)) {
      const next = rows[rows.indexOf(row) + 1];
      db.update(assistantMessages)
        .set({
          projectId: movedTo.projectId ?? null,
          groupId: movedTo.groupId ?? null,
          // An earlier version of the card would make the project a second time.
          ...(row.id !== card.id && row.decision === 'open' && isNewProject(row)
            ? { decision: 'dismissed' as const }
            : {}),
          // A question is kept from the cloud with its answer, which may stay behind.
          ...(row.role === 'person' && next?.localOnly ? { localOnly: true } : {}),
        })
        .where(eq(assistantMessages.id, row.id))
        .run();
    }
    const report: AssistantReport = { ...NOTHING, kind: 'moved', movedTo };
    db.insert(assistantMessages)
      .values({
        ...aboutChat(chatOf(card)),
        role: 'assistant',
        state: 'answered',
        text: reportText(report),
        report,
        createdAt: new Date(),
      })
      .run();
    this.emit('change', chatOf(card));
    this.emit('change', chatOf({ projectId: movedTo.projectId ?? null, groupId: movedTo.groupId ?? null }));
  }

  /** Makes the project of a card. One that is there from an earlier press, whose tasks failed, is taken. */
  private async createProject(
    row: Row,
    proposal: Extract<NonNullable<Row['proposal']>, { kind: 'tasks' }>,
    name?: string,
  ): Promise<typeof proposal.newProject> {
    const wanted = proposal.newProject;
    if (!wanted) return wanted;
    const { db, workspacesDir, call } = this.deps;
    let created = wanted;
    if (!wanted.created) {
      const newProject = { ...wanted, name: name ?? wanted.name };
      // It can be there without the card knowing, when Emberline stopped in between.
      const there = this.nameOf(proposal.projectId);
      if (there) newProject.name = there;
      else await createBlankProject(db, workspacesDir, { id: proposal.projectId, ...newProject });
      created = { ...newProject, created: true };
      this.change(row, { proposal: { ...proposal, newProject: created } });
    }
    // Before its first task starts, which is told of the other projects of the group.
    if (created.group) await joinGroup(db, call, proposal.projectId, created.group);
    return created;
  }

  /**
   * One after the other, as they stand on the card. The first that fails ends it, and the card stays open;
   * in the chat of a group it ends it for its project only.
   */
  private async applyChanges(
    row: Row,
    proposal: Extract<NonNullable<Row['proposal']>, { kind: 'settings' }>,
    { changes: yes, timeZone }: StartAssistantProposalBody,
  ): Promise<AssistantMessage> {
    if (yes?.length !== proposal.changes.length)
      throw conflict('This proposal has changed. Look at it again.', 'proposal_changed');
    // One for a project that was deleted meanwhile does not keep the others from being done.
    const changes = proposal.changes.map((change, i) => this.changes.withoutGone(change, yes[i]!.projectId));
    if (!changes.some((change, i) => change.state === 'open' && yes[i]!.use))
      throw conflict('Choose at least one change.', 'assistant_no_change');
    let now = row;
    const save = (patch: Partial<Row> = {}) => {
      now = this.change(row, { proposal: { ...proposal, changes: [...changes] }, ...patch });
    };
    const failed = new Set<string>();
    for (const [i, change] of changes.entries()) {
      if (change.state !== 'open' || !yes[i]!.use) continue;
      const projectId = 'projectId' in change ? change.projectId : null;
      if (projectId !== null && failed.has(projectId)) {
        changes[i] = { ...change, error: NOT_TRIED };
        save();
        continue;
      }
      const next = await this.changes.apply(change, yes[i]!, timeZone ?? null);
      changes[i] = next;
      // What is done stays done, also when a later one fails or Emberline stops in between.
      save();
      if (next.state === 'done') continue;
      if (row.groupId === null || projectId === null) return this.shown(now);
      failed.add(projectId);
    }
    if (failed.size > 0) return this.shown(now);
    for (const [i, change] of changes.entries())
      if (change.state === 'open') changes[i] = { ...change, state: 'left_out', error: null };
    save({ decision: 'started' });
    return this.shown(now);
  }

  /**
   * The steps of a card, in its order. After one that fails the others of its project are not tried, and
   * the card stays open for them; the steps in other projects are still done.
   */
  private async applyActions(
    row: Row,
    wanted: readonly AssistantAction[],
    timeZone: string | null,
  ): Promise<AssistantMessage> {
    const actions = [...wanted];
    let now = row;
    const save = (patch: Partial<Row> = {}) => {
      now = this.change(row, { proposal: { kind: 'actions', actions: [...actions] }, ...patch });
    };
    const failed = new Set<string>();
    for (const i of actions.keys()) {
      // Not from before the loop: a step can change the ones after it.
      const action = actions[i]!;
      if (action.state === 'done') continue;
      if (action.projectId !== null && failed.has(action.projectId)) {
        actions[i] = { ...action, error: NOT_TRIED };
        save();
        continue;
      }
      try {
        const first = await this.actions.apply(action, timeZone);
        // Without `waits` nobody was told to look at that work first, so it goes into main by itself.
        if (first) await this.sendAgent(chatOf(row), action.projectId!, first, !action.fields.waits);
        actions[i] = { ...action, state: 'done', error: null };
        // The steps after it are about the agent that has just started.
        if (action.id === 'start_task')
          for (const [j, { task }] of actions.entries())
            if (j > i && task?.id === action.task!.id)
              actions[j] = { ...actions[j]!, task: { ...task, runId: this.actions.latestRun(task.id) } };
      } catch (error) {
        actions[i] = { ...action, error: plainReason(error) };
        save();
        if (action.projectId === null) return this.shown(now);
        failed.add(action.projectId);
        continue;
      }
      save();
      if (RUNS_APP.has(action.id) && action.fields.step !== 'files')
        void this.tellWhenUp(action).catch(() => undefined);
    }
    if (failed.size > 0) return this.shown(now);
    save({ decision: 'started' });
    return this.shown(now);
  }

  /** A first start takes minutes: whoever put the phone away meanwhile is told how it ended. */
  private async tellWhenUp({ id, projectId, fields }: AssistantAction): Promise<void> {
    if (!projectId) return;
    const { db, runs, call } = this.deps;
    const asked = Date.now();
    await runs.mainPreviews.settled(projectId, () => false);
    // After an agent's work nobody waits in front of the chat.
    if (!fields.again && Date.now() - asked < TELL_AFTER_MS) return;
    const { status, error } = await call<MainPreviewStatus>(
      'GET',
      `/api/projects/${projectId}/preview${id === 'run_in_docker' ? '' : '?app=1'}`,
    );
    const name = db.select().from(projects).where(eq(projects.id, projectId)).get()?.name;
    if (!name || (status !== 'running' && status !== 'failed')) return;
    const up = status === 'running';
    this.deps.notify?.(`app:${projectId}:${asked}`, {
      event: up ? 'run_finished' : 'waiting_input',
      title: up ? `The app runs: ${name}` : `The app could not start: ${name}`,
      body: up
        ? 'Its address is in the chat with the assistant.'
        : (error ?? 'Open the chat to have it fixed.'),
      priority: up ? 'default' : 'high',
      tags: [up ? 'white_check_mark' : 'x', 'emberline'],
      path: `/projects/${encodeURIComponent(projectId)}/code?view=preview`,
    });
  }

  /** The press on "Let an agent fix it" under an app that did not start: a task with what it said. */
  async fixApp(id: number, inProject?: string): Promise<AssistantMessage> {
    const { db, call } = this.deps;
    const row = this.row(id);
    const { proposal } = row;
    const action =
      proposal?.kind === 'actions'
        ? proposal.actions.find(
            (a) => RUNS_APP.has(a.id) && (inProject === undefined || a.projectId === inProject),
          )
        : undefined;
    if (!action?.projectId || !this.actions.exists(action.projectId))
      throw conflict('This proposal is not open any more.', 'proposal_closed');
    const { projectId } = action;
    const app = await call<MainPreviewStatus>(
      'GET',
      `/api/projects/${projectId}/preview${action.id === 'run_in_docker' ? '' : '?app=1'}`,
    );
    const docker = action.id === 'run_in_docker';
    if ((!docker || app.kind === 'compose') && (app.status === 'running' || app.status === 'starting'))
      throw conflict('The app runs already.', 'app_runs');
    const mask = (text: string) => maskSecrets(text, knownSecrets(db));
    const { language } = getFactorySettings(db);
    return this.sendAgent(
      chatOf(row),
      projectId,
      docker ? dockerFilesTask(app, language, mask) : appFixTask(app, language, mask),
    );
  }

  /** Lets an agent start on a task that the person's press on a card covers. */
  private async sendAgent(
    chat: AssistantChatId,
    projectId: string,
    task: AssistantTask,
    merge = false,
  ): Promise<AssistantMessage> {
    const { db, tickets } = this.deps;
    const busy = this.rows(chat).some(
      (m) =>
        m.proposal?.kind === 'tasks' &&
        m.proposal.projectId === projectId &&
        m.proposal.tasks.some(({ id }) => id === task.id) &&
        m.ticketIds?.some((ticket) => {
          try {
            return tickets.get(ticket).status !== 'done';
          } catch {
            return false;
          }
        }),
    );
    if (busy) throw conflict('An agent takes care of this already.', 'app_fix_running');
    const made = db
      .insert(assistantMessages)
      .values({
        ...aboutChat(chat),
        role: 'assistant',
        state: 'answered',
        text: '',
        proposal: { kind: 'tasks', projectId, tasks: [task] },
        decision: 'open',
        localOnly: projectIsLocalOnly(db, projectId),
        createdAt: new Date(),
      })
      .returning()
      .get();
    this.emit('change', chat);
    try {
      return await this.start(made.id, merge && !this.aftermath(projectId).merges ? { merge } : {});
    } catch (error) {
      // The card that was pressed says why, and its press can be tried again.
      if (this.row(made.id).decision === 'open')
        db.delete(assistantMessages).where(eq(assistantMessages.id, made.id)).run();
      this.emit('change', chat);
      throw error;
    }
  }

  /**
   * An agent did what the app needed before it could start: now it starts, as the person asked. The card
   * is stored with the request's last message, so after a crash it still waits there for a press.
   */
  private goOnWithApp(request: RequestRow): void {
    const { id, projectId } = request;
    const { db } = this.deps;
    const chat = requestChat(request);
    const rows = this.rows(chat);
    this.runTogether(request, rows);
    const tasks = rows.flatMap((m) =>
      m.requestId === id && m.proposal?.kind === 'tasks' ? m.proposal.tasks.map((task) => task.id) : [],
    );
    const action = tasks.includes(DOCKER_FILES)
      ? 'run_in_docker'
      : tasks.includes(APP_FIX)
        ? 'run_app'
        : null;
    if (!action || !projectId) return;
    const before = rows
      .flatMap((m) => (m.proposal?.kind === 'actions' ? m.proposal.actions : []))
      .findLast((a) => a.id === action && a.projectId === projectId);
    const card = db
      .insert(assistantMessages)
      .values({
        ...aboutChat(chat),
        role: 'assistant',
        state: 'answered',
        text: '',
        proposal: {
          kind: 'actions',
          actions: [
            {
              id: action,
              state: 'open',
              error: null,
              projectId,
              task: null,
              schedule: null,
              fields: {
                again: '1',
                ...(before?.fields.path ? { path: before.fields.path } : {}),
                ...(action === 'run_in_docker' ? { step: 'start' } : {}),
              },
            },
          ],
        },
        decision: 'open',
        localOnly: projectIsLocalOnly(db, projectId),
        createdAt: new Date(),
      })
      .returning()
      .get();
    // Once the transaction it is called in has ended.
    setImmediate(() => void this.start(card.id).catch(() => undefined));
  }

  /** Once all of the new projects of a card are built, their app runs, with those it uses. */
  private runTogether({ id }: RequestRow, rows: readonly Row[]): void {
    const { db } = this.deps;
    const card = rows.find((m) => m.requestIds?.includes(id));
    if (card?.proposal?.kind !== 'group_tasks' || !card.proposal.newProjects) return;
    if (card.requestIds!.some((other) => other !== id && this.requests.row(other)?.state !== 'done')) return;
    const made = card.proposal.newProjects.made.filter((p) => this.actions.exists(p.id));
    // A project that another one uses is started by it.
    const top = made.filter((p) => !made.some((other) => other.uses.includes(p.id)));
    const actions = (top.length > 0 ? top : made).map((p) => ({
      id: 'run_app' as const,
      state: 'open' as const,
      error: null,
      projectId: p.id,
      task: null,
      schedule: null,
      fields: {},
    }));
    if (actions.length === 0) return;
    const row = db
      .insert(assistantMessages)
      .values({
        ...aboutChat(chatOf(card)),
        role: 'assistant',
        state: 'answered',
        text: '',
        proposal: { kind: 'actions', actions },
        decision: 'open',
        localOnly: made.some((p) => projectIsLocalOnly(db, p.id)),
        createdAt: new Date(),
      })
      .returning()
      .get();
    // Once the transaction it is called in has ended.
    setImmediate(() => void this.startByItself(row).catch(() => undefined));
  }

  /** The files the person gave in this chat, the newest first. */
  private filesOf(rows: readonly Row[]): KnownFile[] {
    return rows.toReversed().flatMap((row) => knownFiles(row.id, row.files));
  }

  /** `rows`: its chat, when that was read already. */
  private filesNamed(row: Row, ids: readonly string[] = [], rows?: readonly Row[]): KnownFile[] {
    return ids.length === 0
      ? []
      : this.filesOf(rows ?? this.rows(chatOf(row))).filter((file) => ids.includes(file.id));
  }

  /** The originals, for the agent of a task. */
  private attachments(row: Row, ids: readonly string[] | undefined): FactoryAttachmentInput[] {
    return this.filesNamed(row, ids).map((file) => {
      const bytes = this.files.read(file);
      if (!bytes)
        throw conflict(`${file.name} is no longer there. Attach it again.`, 'assistant_file_missing');
      return { name: file.name, mimeType: file.mimeType, dataBase64: bytes.toString('base64') };
    });
  }

  /** Every file of all chats that is still there, with the message it came with. */
  uploads(): {
    file: KnownFile;
    projectId: string | null;
    groupId: string | null;
    createdAt: Date;
    proposed: boolean;
  }[] {
    const rows = this.deps.db
      .select()
      .from(assistantMessages)
      .where(or(isNotNull(assistantMessages.files), eq(assistantMessages.decision, 'open')))
      .all();
    const handed = new Set(
      rows.flatMap((row) => (row.decision === 'open' && !this.goneOf(row) ? handedOn(row) : [])),
    );
    return rows.flatMap(({ id, files, projectId, groupId, createdAt }) =>
      knownFiles(id, files)
        .filter((file) => !file.gone)
        .map((file) => ({ file, projectId, groupId, createdAt, proposed: handed.has(file.id) })),
    );
  }

  /** Deletes a file of a message. The message stays, and shows that the file is gone. */
  deleteFile(messageId: number, index: number): void {
    const row = this.row(messageId);
    const file = row.files?.[index];
    if (!file || file.gone) throw new HttpError(404, 'not_found', 'This file does not exist any more.');
    this.change(row, { files: row.files!.map((f, i) => (i === index ? { ...f, gone: true } : f)) });
    this.files.remove(messageId, index);
  }

  /** A file of a message, or the small copy of a picture. */
  file(messageId: number, index: number, part: 'original' | 'view'): { file: StoredFile; bytes: Buffer } {
    const file = knownFiles(messageId, this.row(messageId).files)[index];
    const bytes = file && this.files.read(file, part);
    if (!bytes) throw new HttpError(404, 'not_found', 'This file does not exist any more.');
    return { file, bytes };
  }

  private edited<T extends AssistantTask>(
    tasks: readonly T[],
    wanted: NonNullable<StartAssistantProposalBody['tasks']>,
  ): T[] {
    const words = new Map(wanted.map((task) => [task.id, task]));
    const chosen = chosenAssistantTasks(tasks, new Set(words.keys()));
    if (chosen.length !== wanted.length)
      throw conflict('This proposal has changed. Look at it again.', 'proposal_changed');
    return chosen.map((task) => ({
      ...task,
      body: words.get(task.id)!.body,
      title: task.kind === 'browser_check' ? BROWSER_CHECK_TITLE : words.get(task.id)!.title,
    }));
  }

  /** What an open proposal is about and was deleted since; the chat about all projects outlives them. */
  private goneOf({ decision, proposal }: Row): AssistantMessage['gone'] {
    if (decision !== 'open' || !proposal) return null;
    if (proposal.kind === 'settings')
      return proposal.changes.some((change) => this.changes.withoutGone(change).state !== 'left_out')
        ? null
        : 'project';
    if (proposal.kind === 'actions')
      return proposal.actions.every((a) => a.projectId !== null && !this.actions.exists(a.projectId))
        ? 'project'
        : null;
    const { db } = this.deps;
    if (proposal.kind === 'group_plan' || proposal.kind === 'group_chat')
      return db.select().from(projectGroups).where(eq(projectGroups.id, proposal.groupId)).get()
        ? null
        : 'group';
    if (proposal.kind === 'group_tasks') return this.stillInGroup(proposal).length > 0 ? null : 'project';
    if (proposal.kind === 'tasks' && proposal.newProject && !proposal.newProject.created) return null;
    return db.select().from(projects).where(eq(projects.id, proposal.projectId)).get() ? null : 'project';
  }

  private open(id: number): Row {
    const row = this.row(id);
    if (row.decision !== 'open' || !row.proposal || this.deciding.has(id))
      throw conflict('This proposal is not open any more.', 'proposal_closed');
    return row;
  }

  private async answer(row: Row): Promise<void> {
    const waiting: Waiting = { execId: `assistant-${row.id}-${randomUUID()}`, stopped: false };
    this.waiting.set(row.id, waiting);
    try {
      const said = await this.ask(row, waiting);
      if (waiting.stopped) return;
      const { proposal } = said;
      if (proposal?.kind === 'tasks' && proposal.newProject)
        proposal.newProject.name = freeProjectName(
          this.deps.db,
          this.deps.workspacesDir,
          proposal.newProject.name,
        );
      if (proposal?.kind === 'group_tasks')
        for (const project of proposal.newProjects?.made ?? [])
          project.name = freeProjectName(this.deps.db, this.deps.workspacesDir, project.name);
      const next = this.change(row, {
        state: 'answered',
        text: said.reply,
        by: said.by,
        unseen: said.unseen,
        proposal: said.proposal,
        refused: said.refused,
        // A card that only leads to a page has nothing to say yes to.
        decision:
          said.proposal && !(said.proposal.kind === 'settings' && said.proposal.changes.length === 0)
            ? 'open'
            : null,
        localOnly: said.localOnly,
      });
      const more = (said.more ?? []).map((proposal) =>
        this.deps.db
          .insert(assistantMessages)
          .values({
            ...aboutChat(chatOf(next)),
            role: 'assistant',
            state: 'answered',
            text: '',
            proposal,
            decision: 'open',
            localOnly: said.localOnly,
            createdAt: new Date(),
          })
          .returning()
          .get(),
      );
      if (more.length > 0) this.emit('change', chatOf(next));
      for (const card of [next, ...more]) await this.startByItself(card, said.readFiles);
    } catch (error) {
      if (waiting.stopped) return;
      this.unsaved.set(row.id, { state: 'failed', text: plainReason(error) });
      this.saveFailed();
    } finally {
      if (this.waiting.get(row.id) === waiting) this.waiting.delete(row.id);
    }
  }

  /** What the person let it do without a press starts now; any other card waits. */
  private async startByItself(row: Row, readFiles = false): Promise<void> {
    if (row.decision !== 'open' || !row.proposal) return;
    try {
      const yes = await this.yesByMode(row.proposal, readFiles, this.asker(chatOf(row)).timeZone);
      if (yes) await this.start(row.id, yes);
    } catch (error) {
      // The card stays open, and says why.
      const now = this.deps.db.select().from(assistantMessages).where(eq(assistantMessages.id, row.id)).get();
      if (now?.decision === 'open') this.change(now, { startError: plainReason(error) });
    }
  }

  /** The yes that a press on this card would say; null when the mode leaves it to the person. */
  private async yesByMode(
    proposal: NonNullable<Row['proposal']>,
    readFiles: boolean,
    zone: string | null,
  ): Promise<StartAssistantProposalBody | null> {
    const { mode } = readAssistantSettings(this.deps.db);
    if (mode === 'plan') return null;
    const full = mode === 'full_auto';
    const timeZone = zone ? { timeZone: zone } : {};
    switch (proposal.kind) {
      case 'group_plan':
      case 'group_chat':
        return {};
      case 'actions':
        return full || !proposal.actions.some((a) => HALF_AUTO_ASKS.has(a.id)) ? timeZone : null;
      case 'settings':
        // An address nobody wrote can come from a file that was read: then a person looks at it.
        return proposal.changes.length > 0 &&
          proposal.changes.every(
            (change) => needsNobody(change, full && !readFiles) && (full || !deletesOld(change)),
          )
          ? { changes: proposal.changes.map(() => ({ use: true })), ...timeZone }
          : null;
      case 'deploy': {
        if (!full) return null;
        // With several places and none named, only the person knows which one.
        const place = this.deps.deploy.meant(proposal.projectId, proposal.place);
        const { next } = await this.deps.deploy.view(proposal.projectId);
        if (!place || !next) return null;
        const { serverId, folder, command } = place;
        return { seen: { commit: next.commit, serverId, folder, command } };
      }
      case 'group_tasks': {
        const after = [...new Set(this.stillInGroup(proposal).map((task) => task.projectId))].map((id) => ({
          id,
          ...this.aftermath(id),
        }));
        const { push, deploy = [], mergeFor = 'request', review } = proposal;
        const merge = review ? false : proposal.merge;
        const deployIn = after.filter((p) => deploy.includes(p.id) && p.deployTo.length > 0).map((p) => p.id);
        return {
          ...(merge !== undefined && (after.some((p) => merge !== p.merges) || mergeFor === 'all' || review)
            ? { merge, ...(mergeFor === 'request' ? {} : { mergeFor }) }
            : {}),
          ...(push && after.some((p) => p.pushTo && !p.pushes) ? { push } : {}),
          ...(deployIn.length > 0 ? { deployIn } : {}),
        };
      }
      case 'tasks': {
        const { merges, pushes, pushTo, deployTo } = this.aftermath(proposal.projectId);
        const { push, deploy, mergeFor = 'request', review } = proposal;
        const merge = review ? false : proposal.merge;
        return {
          ...(merge !== undefined && (merge !== merges || mergeFor === 'all' || review)
            ? { merge, ...(mergeFor === 'request' ? {} : { mergeFor }) }
            : {}),
          ...(push && pushTo && !pushes ? { push } : {}),
          // The server itself is asked about once the work is merged, or not at all in Full auto.
          ...(deploy && deployTo.length > 0 ? { deploy } : {}),
        };
      }
    }
  }

  /** Stores the failed answers that are not stored yet. */
  private saveFailed(): void {
    for (const [id, failed] of this.unsaved) {
      try {
        const known = this.deps.db
          .update(assistantMessages)
          .set(failed)
          .where(eq(assistantMessages.id, id))
          .returning()
          .get();
        this.unsaved.delete(id);
        // Without a row the project or the chat was deleted: nobody waits for this answer.
        if (known) this.emit('change', chatOf(known));
      } catch {
        // Tried again with the next look at a chat, which shows it as failed until then.
      }
    }
  }

  /** The routes to ask, best first. A project that uses only local models asks nobody else. */
  private routes(chat: AssistantChatId): Route[] {
    const { db, installed } = this.deps;
    const { fallbacks } = readAssistantSettings(db);
    const ready = readyAgents(getFactorySettings(db), installed);
    const picked = [firstRoute(db, installed), ...fallbacks].flatMap((choice): Route[] => {
      if (!choice) return [];
      if (isLocalModel(choice.model)) return [{ ...choice, credential: 'login' }];
      const agent = ready.find((r) => r.agent === choice.agent);
      return agent ? [{ ...choice, credential: agent.credential }] : [];
    });
    if (!chatIsLocalOnly(db, chat)) return picked;
    const local = picked.filter((r) => isLocalModel(r.model));
    const [any] = answeringModels(db);
    return local.length > 0 || !any ? local : [{ agent: 'opencode', model: any.id, credential: 'login' }];
  }

  private async ask(
    row: Row,
    waiting: Waiting,
  ): Promise<AssistantAnswer & { by: string; unseen: string[]; readFiles: boolean; localOnly: boolean }> {
    const { db, windows } = this.deps;
    const chat = chatOf(row);
    const routes = this.routes(chat);
    if (routes.length === 0)
      throw conflict(
        chatIsLocalOnly(db, chat)
          ? row.groupId !== null
            ? 'A project of this group uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.'
            : 'This project uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.'
          : 'No agent is ready to answer. Choose one in Settings, under Assistant.',
      );
    addUsage(db, { messages: 1 });
    const limit = readAssistantSettings(db).dailyTokenLimit;
    const failures: string[] = [];
    const tried: string[] = [];
    // The same for each prompt of this answer, also after a look or on another agent.
    let runsNow: Run[] | undefined;
    const recentRuns = () => (runsNow ??= this.deps.runs.recent(RUNS_TOLD_OF));
    for (const chosen of routes) {
      // Claude's own default is a large model, so Automatic means its small one there.
      const small = chosen.agent === 'claude' && chosen.model === 'auto';
      const route = small ? { ...chosen, model: selectSmallModel('claude', tried) } : chosen;
      if (route.agent === 'claude') {
        // Automatic took it before.
        if (tried.includes(route.model)) continue;
        tried.push(route.model);
      }
      const cloud = !isLocalModel(route.model);
      let name =
        route.model === 'auto'
          ? PROVIDER_REGISTRY[route.agent].shortLabel
          : cloud
            ? modelLabel(route.agent, route.model)
            : localModelName(route.model);
      if (cloud && limit !== null && usageToday(db).tokens >= limit) {
        failures.push('the assistant reached its token limit for today');
        continue;
      }
      if (!cloud && !endpointRow(db, parseLocalModel(route.model)?.endpointId ?? '')) {
        failures.push(`the model server of ${name} was removed, so choose another model for the assistant`);
        continue;
      }
      if (
        !(cloud ? routeUsable(db, route) : answeringRoute(db, route.model)) ||
        windows().some((w) => laneCovers(w, laneOf(route)))
      ) {
        failures.push(`${name} is at its usage limit or not ready`);
        continue;
      }
      const scope = assistantScope(db, chat, cloud, (id) => this.deps.deploy.placeNames(id));
      const told = this.told(row, cloud);
      const known = this.filesOf(told);
      const contents = await this.files.contents(known, seesPictures(db, route));
      const pictures = contents.flatMap((file) => file.picture ?? []);
      // Those of the message that is answered.
      const present = known.filter((file) => !file.gone);
      const fresh = present.filter((file) => file.messageId === told.at(-1)?.id).map((file) => file.id);
      const unseen = contents
        .filter((f) => fresh.includes(f.id) && f.text === undefined && !f.picture)
        .map((f) => f.name);
      const found: string[] = [];
      let prompt = await this.promptFor(row, told, scope, contents, unseen, recentRuns);
      let asked: Route = route;
      const read = (output: unknown, guess = false) =>
        readAssistantAnswer(
          output,
          scope,
          { known: present.map((file) => file.id), fresh },
          (...task) => this.workers.named(...task),
          (projectId, key) => existingTask(db, projectId, key),
          (drafts) =>
            this.changes.read(
              drafts,
              scope,
              row.projectId,
              told.filter((m) => m.role === 'person').map((m) => m.text),
            ),
          guess,
          told
            .filter((m) => m.role === 'person')
            .slice(-3)
            .map((m) => m.text)
            .join('\n'),
        );
      const readAll = async (output: unknown, guess = false) => {
        const groupId = goesToGroup(output, scope);
        if (groupId !== null)
          return {
            reply: '',
            proposal: { kind: 'group_chat', groupId },
            refused: null,
          } satisfies AssistantAnswer;
        let answer = read(output, guess);
        const proposal = answer?.proposal;
        if (answer && proposal?.kind === 'tasks') {
          const docker = await this.actions.meantDocker(proposal, told.at(-1)!.text);
          const project = scope.projects.find((p) => p.id === proposal.projectId)?.slug;
          if (docker === 'plain' && project)
            answer = {
              ...answer,
              proposal: null,
              actions: [DraftAction.parse({ do: 'run_in_docker', project })],
            };
          else if (docker && !guess)
            return {
              ...answer,
              proposal: null,
              refused: 'It made a task of running it in Docker.',
              fix: NOT_A_TASK,
            };
        }
        if (!answer?.actions) return answer;
        const actions = await this.actions.read(answer.actions, scope, row.projectId);
        // The card says when the agent's work is not merged by itself.
        if (typeof actions !== 'string')
          for (const { fields, projectId } of actions.actions)
            if (
              fields.step === 'files' &&
              !this.aftermath(projectId!).merges &&
              readAssistantSettings(db).mode === 'plan'
            )
              fields.waits = '1';
        return withActions(answer, actions);
      };
      const ask = async (prompt: string) => {
        let said = await this.askRoute(asked, waiting, prompt, pictures, small);
        if (small && asked === route && !said.ok && MODEL_REFUSED.test(said.reason)) {
          // The list is older than what Claude offers: its own default answers instead.
          name = PROVIDER_REGISTRY.claude.shortLabel;
          asked = { ...route, model: 'auto' };
          said = await this.askRoute(asked, waiting, prompt, pictures);
        }
        const answer = said.ok ? await readAll(said.output) : null;
        return { said, answer, wrongForm: said.ok ? !answer : said.wrongForm };
      };
      let { said, answer, wrongForm } = await ask(prompt);
      const mayAskAgain = () => !(cloud && limit !== null && usageToday(db).tokens >= limit);
      // A model that missed the form once often finds it the second time.
      if (wrongForm && mayAskAgain()) ({ said, answer, wrongForm } = await ask(prompt));
      for (let round = 1; answer?.look && round <= LOOK_ROUNDS && mayAskAgain(); round++) {
        found.push(await this.actions.look(answer.look, scope, this.asker(chat).host));
        // The last question says so: an answer that only wants to look again would tell the person nothing.
        const last =
          round === LOOK_ROUNDS ? ['You have looked often enough: answer now with what you know.'] : [];
        prompt = await this.promptFor(row, told, scope, contents, unseen, recentRuns, [...found, ...last]);
        ({ said, answer, wrongForm } = await ask(prompt));
      }
      if (said.ok && answer?.fix) {
        // A slip is put right between the two of them: the person would only see that no card came.
        const again = mayAskAgain() ? await ask(promptAgain(prompt, said.output, answer)) : null;
        const outputs = [...(again?.said.ok ? [again.said.output] : []), said.output];
        if (again?.answer && !again.answer.fix) answer = again.answer;
        else
          answer =
            (await Promise.all(outputs.map((output) => readAll(output, true)))).find(
              (guessed) => guessed?.proposal,
            ) ??
            again?.answer ??
            answer;
      }
      if (said.ok && answer && inventsAddress(answer.reply, prompt)) {
        const invented = { ...answer, ...INVENTED_ADDRESS };
        const again = mayAskAgain() ? (await ask(promptAgain(prompt, said.output, invented))).answer : null;
        answer =
          again && !again.fix && !again.look && !inventsAddress(again.reply, prompt)
            ? again
            : {
                ...answer,
                reply: withoutInvented(answer.reply, prompt),
                refused: answer.refused ?? INVENTED_ADDRESS.refused,
              };
      }
      if (answer && this.strays(answer, told) && mayAskAgain()) {
        const text = translationPrompt(answer, languageName(this.language()));
        const translated = await this.askRoute(asked, waiting, text, [], small && asked === route);
        if (translated.ok) answer = withTranslation(answer, translated.output, prompt) ?? answer;
      }
      if (!answer) {
        failures.push(said.ok ? `${name} did not answer in the form asked for` : said.reason);
        continue;
      }
      const localOnly =
        !cloud && row.projectId === null && scope.projects.some((p) => projectIsLocalOnly(db, p.id));
      const readFiles =
        found.length > 0 ||
        contents.some((f) => f.text !== undefined || f.picture) ||
        (answer.proposal?.kind === 'settings' &&
          answer.proposal.changes.some((change) => comesFromElsewhere(change, prompt)));
      const { look: _look, ...rest } = answer;
      return { ...rest, by: name, unseen, readFiles, localOnly };
    }
    throw conflict(`No answer came: ${[...new Set(failures)].join('; ')}.`);
  }

  private language(): Language {
    return getFactorySettings(this.deps.db).language;
  }

  /** Whether the person would read something in a language they did not choose. */
  private strays(answer: AssistantAnswer, told: readonly Pick<Row, 'role' | 'text'>[]): boolean {
    const said = told.filter((m) => m.role === 'person').map((m) => m.text);
    if (said.some(namesALanguage)) return false;
    const tasks = tasksOf(answer).map((task) => `${task.title}\n${task.body}`);
    return [answer.reply, tasks.join('\n')].some((text) =>
      inAnotherLanguage(text, this.language(), said.at(-1) ?? ''),
    );
  }

  /** The messages a model is told of, the person's question last. */
  private told(row: Row, cloud: boolean): Row[] {
    const before = row.groupId === null ? null : this.saidBefore(row.groupId);
    const chat = this.rows(chatOf(row))
      .filter((m) => m.id < row.id)
      .flatMap((m) => [...(before?.get(m.id) ?? []), m]);
    // A question whose answer tells of a project that uses only local models stays on the server too.
    return chat
      .filter(
        (m, i) =>
          m.state === 'answered' &&
          !(cloud && (m.localOnly || (m.role === 'person' && chat[i + 1]?.localOnly))),
      )
      .slice(-HISTORY);
  }

  private async promptFor(
    row: Row,
    told: readonly Row[],
    scope: ReturnType<typeof assistantScope>,
    files: readonly FileContent[],
    unseen: readonly string[],
    recentRuns: () => readonly Run[],
    found: readonly string[] = [],
  ): Promise<string> {
    const { db } = this.deps;
    const { language } = getFactorySettings(db);
    // In a chat about one project every step is in that one.
    const nameOf: NameOf = (id) =>
      id === row.projectId
        ? undefined
        : [...scope.projects, ...(scope.others ?? [])].find((p) => p.id === id)?.name;
    return buildAssistantPrompt(db, {
      scope,
      projectId: row.projectId,
      app:
        row.projectId === null
          ? ''
          : await appFacts(this.deps.runs.mainPreviews, row.projectId, this.asker(chatOf(row)).host),
      history: told.map((m) => ({
        role: m.role,
        text: `${m.text}${outcome(m, this.goneOf(m) !== null, nameOf)}${attached(m)}`.trim(),
      })),
      files,
      workers: this.workers.facts(row.projectId),
      settings: await this.changes.facts(scope, row.projectId),
      unseen,
      found,
      runs: recentRuns(),
      windows: this.deps.windows(),
      languageName: languageName(language),
      mode: readAssistantSettings(db).mode,
    });
  }

  private async askRoute(
    route: Route,
    waiting: Waiting,
    prompt: string,
    pictures: readonly Picture[] = [],
    /** The model comes from Claude's own list: it is handed over under exactly that name. */
    listed = false,
  ): Promise<{ ok: true; output: unknown } | { ok: false; reason: string; wrongForm?: boolean }> {
    if (pictures.length > 0) {
      const claude = route.agent === 'claude';
      return this.files.withShared(
        claude
          ? [{ name: 'message.jsonl', bytes: Buffer.from(claudeMessage(prompt, pictures)) }]
          : pictures.map(({ mimeType, bytes }, i) => ({ name: `${i + 1}.${mimeType.split('/')[1]}`, bytes })),
        (paths) => this.askWith(route, waiting, prompt, paths, listed),
      );
    }
    return this.askWith(route, waiting, prompt, [], listed);
  }

  /** `paths`: the pictures; for Claude the whole message, with the pictures in it. */
  private async askWith(
    route: Route,
    waiting: Waiting,
    prompt: string,
    paths: string[],
    listed: boolean,
  ): Promise<{ ok: true; output: unknown } | { ok: false; reason: string; wrongForm?: boolean }> {
    // Nor is the next model asked.
    if (waiting.stopped) throw conflict('You stopped this answer.');
    const { db } = this.deps;
    const how: HowToRun = { execId: waiting.execId };
    const cwd = path.join(this.deps.workspacesDir, FOLDER);
    if (!existsSync(cwd)) mkdirSync(cwd, { recursive: true });
    if (isLocalModel(route.model))
      return askLocalModel(db, {
        prompt,
        schema: ANSWER_SCHEMA,
        cwd,
        timeoutMs: LOCAL_TIMEOUT_MS,
        preferred: route.model,
        noTools: true,
        pictures: paths,
        how,
      });
    const name = PROVIDER_REGISTRY[route.agent].shortLabel;
    const cliModel =
      route.agent !== 'claude' && route.model !== 'auto'
        ? resolveCliModel(route.agent, route.model, route.credential)
        : listed && route.model !== 'auto'
          ? route.model
          : undefined;
    if (cliModel === null)
      return {
        ok: false,
        reason: `${name} does not offer ${modelLabel(route.agent, route.model)} any more`,
      };
    const command = structuredCommand(route.agent, prompt, route.model, ANSWER_SCHEMA, cliModel, true, {
      timeoutMs: ANSWER_TIMEOUT_MS,
    });
    // Nothing to work with, and none of the person's own hooks, servers and skills: only the answer.
    if (command && route.agent === 'claude') {
      if (paths[0]) {
        command.inputFile = paths[0];
        // Pictures go in as a stream only, which then comes out as one too.
        command.args.splice(command.args.indexOf('json'), 1, 'stream-json', '--verbose');
        command.args.push('--input-format', 'stream-json');
      }
      command.args.push(
        '--tools',
        '',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--disable-slash-commands',
        '--system-prompt',
        'You answer one message in the form asked for.',
      );
    }
    const env = getProviderEnvFromSettings(db, route.agent, route.credential);
    const said: Awaited<ReturnType<typeof askInWords>> = command
      ? await runStructuredCommand(route.agent, command, cwd, ANSWER_TIMEOUT_MS, env, how)
      : await askInWords(route.agent, name, {
          prompt,
          schema: ANSWER_SCHEMA,
          model: cliModel,
          pictures: paths,
          cwd,
          env,
          timeoutMs: ANSWER_TIMEOUT_MS,
          how,
        });
    if (said.ok || said.tokens || said.wrongForm)
      addUsage(db, {
        tokens:
          said.tokens ?? estimate(prompt, ANSWER_SCHEMA, said.ok ? JSON.stringify(said.output ?? '') : ''),
        estimated: !said.tokens,
      });
    return said;
  }

  private rows(chat: AssistantChatId): Row[] {
    this.saveFailed();
    return this.deps.db
      .select()
      .from(assistantMessages)
      .where(inChat(chat))
      .orderBy(asc(assistantMessages.id))
      .all()
      .map((row) => ({ ...row, ...this.unsaved.get(row.id) }));
  }

  private row(id: number): Row {
    const row = this.deps.db.select().from(assistantMessages).where(eq(assistantMessages.id, id)).get();
    if (!row) throw new HttpError(404, 'not_found', 'This message does not exist any more.');
    return { ...row, ...this.unsaved.get(id) };
  }

  private change({ id }: Row, patch: Partial<Row>): Row {
    const row = this.deps.db
      .update(assistantMessages)
      .set(patch)
      .where(eq(assistantMessages.id, id))
      .returning()
      .get();
    if (!row) throw new HttpError(404, 'not_found', 'This message does not exist any more.');
    this.emit('change', chatOf(row));
    return row;
  }

  private shown(row: Row, chat?: readonly Row[]): AssistantMessage {
    const { ticketIds, requestId, requestIds, deploymentId, localOnly: _, createdAt, ...rest } = row;
    const { proposal } = row;
    const requests =
      row.decision === 'started'
        ? (requestIds ?? (requestId === null ? [] : [requestId])).flatMap((id) => this.requests.row(id) ?? [])
        : [];
    const [request] = requests;
    const gone = this.goneOf(row);
    const isOpen = row.decision === 'open' && !gone;
    const inGroup = isOpen && proposal?.kind === 'group_tasks' ? this.stillInGroup(proposal) : [];
    return {
      ...rest,
      gone,
      proposal:
        proposal?.kind === 'settings' && row.decision === 'open'
          ? { ...proposal, changes: proposal.changes.map((change) => this.changes.fresh(change)) }
          : proposal?.kind === 'group_tasks' && isOpen
            ? { ...proposal, tasks: inGroup }
            : proposal,
      files: knownFiles(row.id, row.files).map(shownFile),
      unseen: row.unseen ?? [],
      given: this.filesNamed(row, handedOn(row), chat).map(shownFile),
      aftermath: isOpen && row.proposal?.kind === 'tasks' ? this.aftermath(row.proposal.projectId) : null,
      ...(inGroup.length > 0
        ? { aftermaths: Object.fromEntries(inGroup.map((t) => [t.projectId, this.aftermath(t.projectId)])) }
        : {}),
      doneBy:
        isOpen && proposal?.kind === 'tasks'
          ? proposal.tasks.map((task) => this.workers.whoDoes(proposal.projectId, task.persona, task.route))
          : inGroup.map((task) => this.workers.whoDoes(task.projectId, task.persona, task.route)),
      tickets: (ticketIds ?? []).flatMap((id) => this.made(id)),
      request: request
        ? {
            open: requests.some((r) => r.state === 'open'),
            stopped: !requests.some((r) => r.state === 'open') && requests.some((r) => r.state === 'stopped'),
            merge: request.merge,
            hold: request.hold,
            pushTo: requests.find((r) => r.pushTo)?.pushTo ?? null,
            deploy: requests.some((r) => r.deploy),
          }
        : null,
      deployment: deploymentId === null ? null : this.deps.deploy.result(deploymentId),
      createdAt: createdAt.toISOString(),
    };
  }

  /** A task that was started from a card, as far as it is now; none when it was deleted. */
  private made(ticketId: string): AssistantMessage['tickets'] {
    try {
      const { id, projectId, key, title, status, blockedBy } = this.deps.tickets.get(ticketId);
      const run = status === 'done' ? null : (this.deps.runs.latestRunForTicket(id)?.status ?? null);
      return [
        {
          id,
          projectId,
          key,
          title,
          status,
          run,
          waitsFor: blockedBy.map((x) => (x.otherProject ? `${x.key} (${x.otherProject.name})` : x.key)),
        },
      ];
    } catch {
      return [];
    }
  }

  private aftermath(projectId: string): AssistantAftermath {
    const { mergeWhenChecksPass } = effectiveFactorySettings(this.deps.db, projectId);
    return {
      merges: mergeWhenChecksPass,
      pushes: readRepositorySettings(this.deps.db, projectId).keepMainPushed,
      pushTo: pushTargetOf(this.deps.db, projectId),
      deployTo: this.deps.deploy.places(projectId).map((place) => place.name),
    };
  }
}

/** A pause after which people talk about something else. */
const PAUSE_MS = 12 * 60 * 60_000;

type GroupTasks = Extract<NonNullable<Row['proposal']>, { kind: 'group_tasks' }>;

/** Messages of a project's chat that the group's chat hears of. */
const SAID_BEFORE = 6;

const NOT_TRIED = 'An earlier step in this project failed, so this one was not tried.';

/** The assistant asked something back: what was said before belongs to the same wish. */
const asksBack = ({ text }: Row): boolean =>
  /[?？؟][\s*_"')»”]*$/m.test(text.replaceAll(/```[\s\S]*?```/g, ''));

const isNewProject = ({ proposal }: Row): boolean =>
  (proposal?.kind === 'tasks' && proposal.newProject !== undefined) ||
  (proposal?.kind === 'group_tasks' && proposal.newProjects !== undefined);

/**
 * The messages of a chat that belong to the card of a new project: back to the last thing that was
 * started or reported, or to a long pause. A card for something else that still waits stays where it is.
 * The chat of a project is mostly about that project: from there only the wish itself goes, with what the
 * assistant asked back and earlier versions of the card.
 */
function talkBefore(rows: readonly Row[], cardId: number, files: readonly string[]): Row[] {
  const end = rows.findIndex((row) => row.id === cardId);
  let start = end;
  while (start > 0) {
    const before = rows[start - 1]!;
    if (before.report || before.decision === 'started') break;
    if (rows[start]!.createdAt.getTime() - before.createdAt.getTime() > PAUSE_MS) break;
    if (
      before.projectId !== null &&
      before.role === 'assistant' &&
      !isNewProject(before) &&
      !asksBack(before)
    )
      break;
    start -= 1;
  }
  return rows.filter(
    (row, i) =>
      i === end ||
      (i >= start && i < end && (row.decision !== 'open' || isNewProject(row))) ||
      // The card shows the files its agent got, also from earlier.
      (i < start && knownFiles(row.id, row.files).some((file) => files.includes(file.id))),
  );
}

const GONE = {
  project: PROJECT_GONE,
  group: 'This group does not exist any more.',
};

const inChat = (chat: AssistantChatId) => {
  const groupId = groupOfChat(chat);
  if (groupId !== null) return eq(assistantMessages.groupId, groupId);
  return chat === null
    ? and(isNull(assistantMessages.projectId), isNull(assistantMessages.groupId))
    : eq(assistantMessages.projectId, chat);
};

/** The files a proposal hands on, by id. */
const handedOn = ({ proposal }: Row): string[] =>
  (proposal?.kind === 'tasks' || proposal?.kind === 'group_tasks'
    ? proposal.tasks.flatMap((task) => task.files ?? [])
    : proposal?.kind === 'group_plan'
      ? proposal.files
      : undefined) ?? [];

/** What came of a proposal, so a later answer knows; the assistant never sees the card itself. */
function outcome({ proposal, decision, refused, report }: Row, gone: boolean, nameOf: NameOf): string {
  if (!proposal)
    return refused
      ? `\n(The person got no card for what you said here: ${refused} It can be proposed again.)`
      : '';
  const became = { open: 'not decided yet', started: 'started by the person', dismissed: 'turned down' };
  if (proposal.kind === 'settings')
    return proposal.changes.length === 0
      ? ''
      : `\n(You proposed: ${proposal.changes.map((change) => changeText(change, nameOf)).join('; ')}. ${decision === 'dismissed' ? 'The person turned down what is not done.' : ''})`;
  if (proposal.kind === 'actions')
    return `\n(You proposed: ${proposal.actions.map((a) => `${actionText(a, nameOf)}${a.error ? `, which failed: ${a.error}` : a.state === 'done' ? (a.id === 'run_app' ? ', done; the card shows its address and whether it still runs' : ', done') : ''}`).join('; ')}. ${gone ? 'What it was for was deleted since' : became[decision ?? 'open']}.)`;
  const inProject = (id: string) => {
    const name = nameOf(id);
    return name ? ` in ${name}` : '';
  };
  const what =
    proposal.kind === 'group_tasks'
      ? `${proposal.newProjects ? `the new projects ${proposal.newProjects.made.map((p) => p.name).join(', ')} in the group ${JSON.stringify(proposal.newProjects.name)} with ` : ''}${proposal.tasks.map((task) => `${task.title}${inProject(task.projectId)}`).join('; ')}`
      : proposal.kind === 'tasks'
        ? `${proposal.newProject ? `a new project ${JSON.stringify(proposal.newProject.name)} with ` : ''}${proposal.tasks.map((task) => task.title).join('; ')}${inProject(proposal.projectId)}`
        : proposal.kind === 'group_chat'
          ? 'to go on in the chat of the group'
          : proposal.kind === 'group_plan'
            ? 'a plan for the group'
            : `the deploy${inProject(proposal.projectId)}${proposal.place ? ` to ${JSON.stringify(proposal.place)}` : ''}`;
  return `\n(${report ? 'Emberline' : 'You'} proposed: ${what}. ${gone ? 'never decided, and what it was for was deleted since' : became[decision ?? 'open']}.)`;
}

/** The app's own words for a check in the browser, with what to look at. */
const checkBody = (what: string): string =>
  what ? `${BROWSER_CHECK_BODY}\n\n${CHECK_HEADING}\n\n${what}` : BROWSER_CHECK_BODY;

/** What a later answer is told of a report. The words of agents stay out: only the state is told. */
function reportText(
  { kind, ticket, reason, tasks, pushedTo, deploy, movedTo }: AssistantReport,
  project?: string,
): string {
  const task = ticket ? `${ticket.key} (${ticket.title})` : '';
  const where = project ? ` in ${project}` : '';
  const news = {
    moved: `the talk about the new ${movedTo?.groupId ? 'projects of the group' : 'project'} ${JSON.stringify(movedTo?.name ?? '')} goes on in the chat of that ${movedTo?.groupId ? 'group' : 'project'}`,
    needs_you: `${task}: ${RUN_STATUS_LABELS.needs_you} (${reason})`,
    ready: `${task}: ${RUN_STATUS_LABELS.ready}`,
    problems: `${task}: the check in the browser found problems`,
    not_started: `${task} could not start`,
    push_failed: `the request${where} is done and merged, but the push failed`,
    done: `the request${where} is done (tasks: ${tasks})${pushedTo ? ` and pushed to ${pushedTo.branch}` : ''}${deploy === 'ask' ? '; the deploy comes next' : ''}`,
  }[kind];
  return `Emberline told the person: ${news}.`;
}

import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  type AgentId,
  type AssistantAftermath,
  type AssistantMessage,
  type AssistantTask,
  type AssistantView,
  BROWSER_CHECK_BODY,
  BROWSER_CHECK_TITLE,
  browserCheckTitle,
  chosenAssistantTasks,
  isLocalModel,
  laneCovers,
  laneOf,
  localModelName,
  modelLabel,
  PROVIDER_REGISTRY,
  type QuotaWindow,
  readyAgents,
  resolveCliModel,
  selectSmallModel,
  type Route,
  type Run,
  type SendAssistantMessageBody,
  StartAssistantProposalBody,
  type UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import { asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readRepositorySettings } from '../db/project-settings.js';
import { assistantMessages, projects, tickets } from '../db/schema.js';
import { askLocalModel, projectIsLocalOnly } from '../endpoints/local-only.js';
import { answeringModels, answeringRoute } from '../endpoints/store.js';
import { languageName } from '../i18n.js';
import { conflict, HttpError } from '../errors.js';
import { runStructuredCommand, structuredCommand } from '../factory/rival-critic.js';
import {
  effectiveFactorySettings,
  getFactorySettings,
  getProviderEnvFromSettings,
  routeUsable,
} from '../factory/settings.js';
import type { TicketService } from '../tickets/service.js';
import { askInWords } from './agents.js';
import {
  ANSWER_SCHEMA,
  type AssistantAnswer,
  assistantScope,
  buildAssistantPrompt,
  readAssistantAnswer,
} from './prompt.js';
import {
  addUsage,
  assistantView,
  firstRoute,
  readAssistantSettings,
  updateAssistantSettings,
  usageToday,
} from './settings.js';

const ANSWER_TIMEOUT_MS = 2 * 60_000;
/** A local model may have to be loaded first. */
const LOCAL_TIMEOUT_MS = 5 * 60_000;
/** Messages told again with a new one; older ones are only shown. */
const HISTORY = 8;
/** Messages kept in each chat. */
const KEPT = 200;
/** What Claude Code says of a model that does not exist, or not for this account. */
const MODEL_REFUSED = /issue with the selected model|model\b.*(?:not exist|not found|not available)/i;
/** An empty folder in the workspaces: an agent that starts there may read no project (project-confine.ts). */
const FOLDER = '.emberline-assistant';

type Row = typeof assistantMessages.$inferSelect;

interface AssistantServiceEvents {
  /** The chat about this project changed; null: the one about all of them. */
  change: [projectId: string | null];
}

export interface AssistantServiceDeps {
  db: Db;
  tickets: Pick<TicketService, 'createGroupPlan' | 'startInOrder'>;
  runs: () => Run[];
  windows: () => readonly QuotaWindow[];
  installed: (agent: AgentId) => boolean;
  workspacesDir: string;
}

const estimate = (...texts: string[]): number =>
  Math.ceil(texts.reduce((sum, text) => sum + text.length, 0) / 4);

/**
 * The built-in assistant: a chat per project and one about all of them. Each message is one question
 * to an agent's own CLI, or to a local model. What it proposes stands on a card, and core makes the
 * tasks once the person agrees.
 */
export class AssistantService extends EventEmitter<AssistantServiceEvents> {
  private readonly deciding = new Set<number>();

  constructor(private readonly deps: AssistantServiceDeps) {
    super();
    deps.db
      .update(assistantMessages)
      .set({ state: 'failed', text: 'Emberline restarted before the answer came.' })
      .where(eq(assistantMessages.state, 'thinking'))
      .run();
  }

  view(): AssistantView {
    const { db, installed } = this.deps;
    const latest = db
      .select({ projectId: assistantMessages.projectId, id: assistantMessages.id })
      .from(assistantMessages)
      .orderBy(desc(assistantMessages.id))
      .limit(1)
      .get();
    return assistantView(db, installed, latest ?? null);
  }

  update(patch: UpdateAssistantSettingsBody): AssistantView {
    updateAssistantSettings(this.deps.db, patch);
    return this.view();
  }

  messages(projectId: string | null): AssistantMessage[] {
    return this.rows(projectId).map((row) => this.shown(row));
  }

  /** Stores the message and answers in the background: the person may close the page meanwhile. */
  send({ projectId, text }: SendAssistantMessageBody): AssistantMessage[] {
    const { db } = this.deps;
    if (projectId !== null && !db.select().from(projects).where(eq(projects.id, projectId)).get())
      throw new HttpError(404, 'not_found', 'project not found');
    if (!readAssistantSettings(db).enabled)
      throw conflict('The assistant is off. Turn it on in Settings.', 'assistant_off');
    const before = this.rows(projectId);
    if (before.some((row) => row.state === 'thinking'))
      throw conflict('The assistant still answers your last message.', 'assistant_busy');
    const createdAt = new Date();
    const answer = db.transaction((tx) => {
      const add = (row: Pick<Row, 'role' | 'state' | 'text'>) =>
        tx
          .insert(assistantMessages)
          .values({ projectId, createdAt, ...row })
          .returning()
          .get();
      add({ role: 'person', state: 'answered', text: text.trim() });
      const old = before.slice(0, Math.max(0, before.length + 2 - KEPT)).map((row) => row.id);
      if (old.length > 0) tx.delete(assistantMessages).where(inArray(assistantMessages.id, old)).run();
      return add({ role: 'assistant', state: 'thinking', text: '' });
    });
    this.emit('change', projectId);
    void this.answer(answer);
    return this.messages(projectId);
  }

  /** Asks again for an answer that failed. */
  retry(id: number): AssistantMessage {
    const row = this.row(id);
    if (row.state !== 'failed' || this.rows(row.projectId).at(-1)?.id !== id)
      throw conflict('Only the last answer can be asked for again.', 'assistant_no_retry');
    if (!readAssistantSettings(this.deps.db).enabled)
      throw conflict('The assistant is off. Turn it on in Settings.', 'assistant_off');
    const next = this.change(row, { state: 'thinking', text: '' });
    void this.answer(next);
    return this.shown(next);
  }

  /** Empties a chat; the tasks made in it stay. */
  clear(projectId: string | null): void {
    if (this.rows(projectId).some((row) => row.state === 'thinking' || this.deciding.has(row.id)))
      throw conflict('The assistant still answers your last message.', 'assistant_busy');
    this.deps.db.delete(assistantMessages).where(inChat(projectId)).run();
    this.emit('change', projectId);
  }

  dismiss(id: number): AssistantMessage {
    return this.shown(this.change(this.open(id), { decision: 'dismissed' }));
  }

  /** The person's yes. */
  async start(id: number, input: StartAssistantProposalBody = {}): Promise<AssistantMessage> {
    const body = StartAssistantProposalBody.parse(input);
    const row = this.open(id);
    const proposal = row.proposal!;
    this.deciding.add(id);
    try {
      if (proposal.kind === 'group_plan') {
        const { ticket, startError } = await this.deps.tickets.createGroupPlan(proposal.groupId, {
          prompt: proposal.request,
        });
        return this.shown(this.change(row, { decision: 'started', ticketIds: [ticket.id], startError }));
      }
      const tasks = body.tasks ? this.edited(proposal.tasks, body.tasks) : proposal.tasks;
      const { language } = getFactorySettings(this.deps.db);
      const { startError } = await this.deps.tickets.startInOrder(
        proposal.projectId,
        tasks.map((task) => ({
          ...task,
          title: task.kind === 'browser_check' ? browserCheckTitle(language) : task.title,
          body: task.kind === 'browser_check' ? checkBody(task.body) : task.body,
        })),
        (ticketIds) =>
          void this.change(row, {
            decision: 'started',
            proposal: { ...proposal, tasks },
            ticketIds,
            startError: null,
          }),
      );
      return this.shown(startError ? this.change(row, { startError }) : this.row(id));
    } finally {
      this.deciding.delete(id);
    }
  }

  private edited(
    tasks: readonly AssistantTask[],
    wanted: NonNullable<StartAssistantProposalBody['tasks']>,
  ): AssistantTask[] {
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

  private open(id: number): Row {
    const row = this.row(id);
    if (row.decision !== 'open' || !row.proposal || this.deciding.has(id))
      throw conflict('This proposal is not open any more.', 'proposal_closed');
    return row;
  }

  private async answer(row: Row): Promise<void> {
    try {
      const said = await this.ask(row);
      const next = this.change(row, {
        state: 'answered',
        text: said.reply,
        by: said.by,
        proposal: said.proposal,
        refused: said.refused,
        decision: said.proposal ? 'open' : null,
        localOnly: said.localOnly,
      });
      if (!next.proposal || !readAssistantSettings(this.deps.db).startWithoutAsking) return;
      try {
        await this.start(row.id);
      } catch (error) {
        // The card stays open, and says why.
        this.change(next, { startError: (error as Error).message });
      }
    } catch (error) {
      try {
        this.change(row, { state: 'failed', text: (error as Error).message });
      } catch {
        // The project was deleted, or core stops: nobody waits for this answer.
      }
    }
  }

  /** The routes to ask, best first. A project that uses only local models asks nobody else. */
  private routes(projectId: string | null): Route[] {
    const { db, installed } = this.deps;
    const { fallbacks } = readAssistantSettings(db);
    const ready = readyAgents(getFactorySettings(db), installed);
    const picked = [firstRoute(db, installed), ...fallbacks].flatMap((choice): Route[] => {
      if (!choice) return [];
      if (isLocalModel(choice.model)) return [{ ...choice, credential: 'login' }];
      const agent = ready.find((r) => r.agent === choice.agent);
      return agent ? [{ ...choice, credential: agent.credential }] : [];
    });
    if (projectId === null || !projectIsLocalOnly(db, projectId)) return picked;
    const local = picked.filter((r) => isLocalModel(r.model));
    const [any] = answeringModels(db);
    return local.length > 0 || !any ? local : [{ agent: 'opencode', model: any.id, credential: 'login' }];
  }

  private async ask(row: Row): Promise<AssistantAnswer & { by: string; localOnly: boolean }> {
    const { db, windows } = this.deps;
    const routes = this.routes(row.projectId);
    if (routes.length === 0)
      throw conflict(
        row.projectId !== null && projectIsLocalOnly(db, row.projectId)
          ? 'This project uses only local models, and none is ready. Connect a server and test a model in Settings, under Local models.'
          : 'No agent is ready to answer. Choose one in Settings, under Assistant.',
      );
    addUsage(db, { messages: 1 });
    const limit = readAssistantSettings(db).dailyTokenLimit;
    const failures: string[] = [];
    const tried: string[] = [];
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
      if (
        !(cloud ? routeUsable(db, route) : answeringRoute(db, route.model)) ||
        windows().some((w) => laneCovers(w, laneOf(route)))
      ) {
        failures.push(`${name} is at its usage limit or not ready`);
        continue;
      }
      const scope = assistantScope(db, row.projectId, cloud);
      const prompt = this.promptFor(row, scope, cloud);
      let asked: Route = route;
      const ask = async () => {
        let said = await this.askRoute(asked, prompt, small);
        if (small && asked === route && !said.ok && MODEL_REFUSED.test(said.reason)) {
          // The list is older than what Claude offers: its own default answers instead.
          name = PROVIDER_REGISTRY.claude.shortLabel;
          asked = { ...route, model: 'auto' };
          said = await this.askRoute(asked, prompt);
        }
        const answer = said.ok ? readAssistantAnswer(said.output, scope) : null;
        return { said, answer, wrongForm: said.ok ? !answer : said.wrongForm };
      };
      let { said, answer, wrongForm } = await ask();
      // A model that missed the form once often finds it the second time.
      if (wrongForm && !(cloud && limit !== null && usageToday(db).tokens >= limit))
        ({ said, answer, wrongForm } = await ask());
      if (!answer) {
        failures.push(said.ok ? `${name} did not answer in the form asked for` : said.reason);
        continue;
      }
      const localOnly =
        !cloud && row.projectId === null && scope.projects.some((p) => projectIsLocalOnly(db, p.id));
      return { ...answer, by: name, localOnly };
    }
    throw conflict(`No answer came: ${[...new Set(failures)].join('; ')}.`);
  }

  private promptFor(row: Row, scope: ReturnType<typeof assistantScope>, cloud: boolean): string {
    const { db } = this.deps;
    const { language } = getFactorySettings(db);
    const chat = this.rows(row.projectId).filter((m) => m.id < row.id);
    // A question whose answer tells of a project that uses only local models stays on the server too.
    const told = chat.filter(
      (m, i) => m.state === 'answered' && !(cloud && (m.localOnly || chat[i + 1]?.localOnly)),
    );
    return buildAssistantPrompt(db, {
      scope,
      projectId: row.projectId,
      history: told.slice(-HISTORY).map((m) => ({ role: m.role, text: `${m.text}${outcome(m)}` })),
      runs: this.deps.runs(),
      windows: this.deps.windows(),
      languageName: languageName(language),
    });
  }

  private async askRoute(
    route: Route,
    prompt: string,
    /** The model comes from Claude's own list: it is handed over under exactly that name. */
    listed = false,
  ): Promise<{ ok: true; output: unknown } | { ok: false; reason: string; wrongForm?: boolean }> {
    const { db } = this.deps;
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
    const command = structuredCommand(route.agent, prompt, route.model, ANSWER_SCHEMA, cliModel, true);
    // Nothing to work with, and none of the person's own hooks, servers and skills: only the answer.
    if (route.agent === 'claude')
      command?.args.push(
        '--tools',
        '',
        '--strict-mcp-config',
        '--setting-sources',
        '',
        '--disable-slash-commands',
        '--system-prompt',
        'You answer one message in the form asked for.',
      );
    const env = getProviderEnvFromSettings(db, route.agent, route.credential);
    const said: Awaited<ReturnType<typeof askInWords>> = command
      ? await runStructuredCommand(route.agent, command, cwd, ANSWER_TIMEOUT_MS, env)
      : await askInWords(route.agent, name, {
          prompt,
          schema: ANSWER_SCHEMA,
          model: cliModel,
          cwd,
          env,
          timeoutMs: ANSWER_TIMEOUT_MS,
        });
    if (said.ok || said.tokens || said.wrongForm)
      addUsage(db, {
        tokens:
          said.tokens ?? estimate(prompt, ANSWER_SCHEMA, said.ok ? JSON.stringify(said.output ?? '') : ''),
        estimated: !said.tokens,
      });
    return said;
  }

  private rows(projectId: string | null): Row[] {
    return this.deps.db
      .select()
      .from(assistantMessages)
      .where(inChat(projectId))
      .orderBy(asc(assistantMessages.id))
      .all();
  }

  private row(id: number): Row {
    const row = this.deps.db.select().from(assistantMessages).where(eq(assistantMessages.id, id)).get();
    if (!row) throw new HttpError(404, 'not_found', 'This message does not exist any more.');
    return row;
  }

  private change({ id }: Row, patch: Partial<Row>): Row {
    const row = this.deps.db
      .update(assistantMessages)
      .set(patch)
      .where(eq(assistantMessages.id, id))
      .returning()
      .get();
    if (!row) throw new HttpError(404, 'not_found', 'This message does not exist any more.');
    this.emit('change', row.projectId);
    return row;
  }

  private shown(row: Row): AssistantMessage {
    const { db } = this.deps;
    const { ticketIds, localOnly: _, createdAt, ...rest } = row;
    const made =
      ticketIds && ticketIds.length > 0
        ? db
            .select({ id: tickets.id, projectId: tickets.projectId, key: tickets.key, title: tickets.title })
            .from(tickets)
            .where(inArray(tickets.id, ticketIds))
            .orderBy(asc(tickets.number))
            .all()
        : [];
    return {
      ...rest,
      aftermath:
        row.decision === 'open' && row.proposal?.kind === 'tasks'
          ? this.aftermath(row.proposal.projectId)
          : null,
      tickets: made,
      createdAt: createdAt.toISOString(),
    };
  }

  private aftermath(projectId: string): AssistantAftermath {
    const { mergeWhenChecksPass, autoPickupReady } = effectiveFactorySettings(this.deps.db, projectId);
    return {
      merges: mergeWhenChecksPass,
      startsNext: autoPickupReady,
      pushes: readRepositorySettings(this.deps.db, projectId).keepMainPushed,
    };
  }
}

const inChat = (projectId: string | null) =>
  projectId === null ? isNull(assistantMessages.projectId) : eq(assistantMessages.projectId, projectId);

/** What came of a proposal, so a later answer knows; the assistant never sees the card itself. */
function outcome({ proposal, decision, refused }: Row): string {
  if (refused) return '\n(Emberline refused what you proposed here.)';
  if (!proposal) return '';
  const what =
    proposal.kind === 'tasks' ? proposal.tasks.map((task) => task.title).join('; ') : 'a plan for the group';
  const became = { open: 'not decided yet', started: 'started by the person', dismissed: 'turned down' };
  return `\n(You proposed: ${what}. ${became[decision ?? 'open']}.)`;
}

/** The app's own words for a check in the browser, with what to look at. */
const checkBody = (what: string): string =>
  what ? `${BROWSER_CHECK_BODY}\n\n## What to try\n\n${what}` : BROWSER_CHECK_BODY;

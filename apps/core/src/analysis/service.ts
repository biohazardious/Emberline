/**
 * Looking a whole project over: programs that scan it, and an agent that reads it. One report for each
 * time; nothing in the project is changed. What is found can become a task or an issue.
 */
import { EventEmitter } from 'node:events';
import {
  type AgentId,
  type AnalysesView,
  type Analysis,
  type AnalysisFinding,
  type AnalysisIssues,
  type AnalysisStep,
  type AnalysisSummary,
  type AnalysisTopic,
  DEEP_TOPICS,
  type DeepTopic,
  FINDING_LEVELS,
  type FindingCounts,
  FindingIssueBody,
  FindingTasksBody,
  isScanTopic,
  type PassedOver,
  type QuotaWindow,
  type Run,
  SCAN_TOPICS,
  START_WORK,
  StartAnalysisBody,
  type TicketStatus,
  UpdateFindingBody,
  type AnalysisSettingsView,
} from '@emberline/protocol';
import { and, desc, eq, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { cancelCommand, isRunnerGone } from '../command-exec.js';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { analyses, analysisFindings, projects, tickets } from '../db/schema.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { getFactorySettings } from '../factory/settings.js';
import type { ForgeService } from '../forge/service.js';
import { languageName, speakerOf } from '../i18n.js';
import { KeyedMutex } from '../keyed-mutex.js';
import type { NotificationMessage } from '../notifications/service.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import type { RunService } from '../runs/service.js';
import { knownSecrets } from '../secrets/known.js';
import { maskSecrets } from '../secrets/patterns.js';
import { clipText, stripControlChars } from '../text/control-chars.js';
import type { TicketService } from '../tickets/service.js';
import { changedSince, type ChangedFile, headOf } from './changes.js';
import { byLevel, type FoundThing, maybeSecret } from './findings.js';
import { analysisSettings, changeAnalysisSettings, dueAnalyses } from './schedule.js';
import { DEFAULT_LIMIT, NobodyReads, projectFiles, ProjectReader, type Where } from './reader.js';
import { scanProject } from './scan.js';
import { SCANNER_NAMES, SCANNER_OF, type Scanners } from './scanners.js';

type Row = typeof analyses.$inferSelect;
type FindingRow = typeof analysisFindings.$inferSelect;
type Step = AnalysisStep['topic'];
/** What the numbers of a report are made of. */
const COUNTED = {
  analysisId: analysisFindings.analysisId,
  topic: analysisFindings.topic,
  area: analysisFindings.area,
  level: analysisFindings.level,
  hidden: analysisFindings.hidden,
  falseAlarm: analysisFindings.falseAlarm,
  fresh: analysisFindings.fresh,
};
type Counted = Pick<FindingRow, keyof typeof COUNTED>;

/** Reports that are kept for each project. */
const KEPT = 10;
/** Findings an agent explains at a time. */
const EXPLAINED = 60;
const RETRY_MS = 3_000;
const TICK_MS = 60_000;
/** How often a step starts again because the runner went away during it. */
const RUNNER_TRIES = 4;
const NO_REAL_KEY = 'It does not look like a real password or key.';
const PRIORITY = { urgent: 3, important: 2, minor: 1 } as const;

export interface AnalysisDeps {
  db: Db;
  tickets: TicketService;
  runs: Pick<RunService, 'on' | 'off' | 'latestRunForTicket'>;
  forge: Pick<ForgeService, 'projectRemote' | 'issues'>;
  scanners: Scanners;
  ptyd: PtydBridge;
  installed: (agent: AgentId) => boolean;
  windows: () => readonly QuotaWindow[];
  notify?: (occurrence: string, message: NotificationMessage) => void;
  /** Throws while Emberline is about to restart. */
  assertMayStart?: () => void;
  timeZone?: string;
  log?: (message: string, error: unknown) => void;
  retryMs?: number;
}

/** A path as it stands in the project; an agent may name the whole one, or that of its copy. */
const placeIn = (cwd: string, file: string | null | undefined): string | null =>
  (file ?? '')
    .trim()
    .replace(`${cwd}/`, '')
    .replace(/^\/tmp\/emberline-[\da-f-]+\//, '')
    .replace(/^\.?\/+/, '')
    .slice(0, 300) || null;

/** What counts: neither left as it is by the person nor a false alarm. */
const stands = (f: Pick<FindingRow, 'hidden' | 'falseAlarm'>): boolean => !f.hidden && !f.falseAlarm;

/** What agents start on by themselves; an idea is for the person to choose. */
const isFault = (f: Pick<FindingRow, 'area'>): boolean => f.area !== 'ideas';

const newThings = (n: number): string =>
  n === 0 ? 'It found nothing new.' : n === 1 ? 'It found 1 new thing.' : `It found ${n} new things.`;

const execIdOf = (id: number, topic: Step) => `analysis-${id}-${topic}`;

export class AnalysisService extends EventEmitter<{ change: [projectId: string] }> {
  private readonly db: Db;
  private readonly reader: ProjectReader;
  private readonly closing = new AbortController();
  /** The findings an issue is being opened for. */
  private readonly opening = new KeyedMutex();
  /** Which start of an analysis is the current one: it can be stopped and started again at once. */
  private readonly turns = new Map<number, symbol>();
  /** Counts how often the runner went away. */
  private drops = 0;
  private timer?: NodeJS.Timeout;
  private readonly timeZone: string;
  private readonly onStatus = (status: string) => {
    if (status !== 'connected') this.drops++;
  };

  /** The report shows how far the tasks are. */
  private readonly onMoved = ({ id, projectId }: { id: string; projectId: string }) => {
    const found = this.db.select().from(analysisFindings).where(eq(analysisFindings.ticketId, id)).get();
    if (found) this.emit('change', projectId);
  };

  private readonly onRun = ({ ticketId, projectId }: Run, stateChanged: boolean) => {
    if (stateChanged && ticketId) this.onMoved({ id: ticketId, projectId });
  };

  constructor(private readonly deps: AnalysisDeps) {
    super();
    this.db = deps.db;
    this.timeZone = deps.timeZone ?? 'UTC';
    this.reader = new ProjectReader({
      db: deps.db,
      installed: deps.installed,
      windows: deps.windows,
      locks: () => deps.ptyd.confines === true,
    });
    deps.ptyd.on('status', this.onStatus);
    deps.tickets.on('moved', this.onMoved);
    deps.runs.on('run', this.onRun);
  }

  /** Goes on with what was under way when Emberline stopped. */
  start(): void {
    for (const row of this.db.select().from(analyses).where(eq(analyses.state, 'running')).all())
      this.run(row.id);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
    this.closing.abort();
    this.deps.ptyd.off('status', this.onStatus);
    this.deps.tickets.off('moved', this.onMoved);
    this.deps.runs.off('run', this.onRun);
  }

  // What is shown

  private project(projectId: string) {
    const row = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!row) throw notFound('no such project');
    return row;
  }

  private row(projectId: string, id: number): Row {
    const row = this.db.select().from(analyses).where(eq(analyses.id, id)).get();
    if (row?.projectId !== projectId) throw notFound('This analysis does not exist any more.');
    return row;
  }

  private findings(id: number): FindingRow[] {
    return this.db
      .select()
      .from(analysisFindings)
      .where(eq(analysisFindings.analysisId, id))
      .orderBy(analysisFindings.id)
      .all()
      .sort(byLevel);
  }

  private counted(id: number): Counted[] {
    return this.db.select(COUNTED).from(analysisFindings).where(eq(analysisFindings.analysisId, id)).all();
  }

  private summary(row: Row, findings: readonly Counted[] = this.counted(row.id)): AnalysisSummary {
    const shown = findings.filter(stands);
    const faults = shown.filter(isFault);
    const count = (of: readonly Counted[]): FindingCounts => {
      const at = (level: FindingRow['level']) => of.filter((f) => f.level === level).length;
      return { urgent: at('urgent'), important: at('important'), minor: at('minor') };
    };
    return {
      id: row.id,
      state: row.state,
      steps: row.steps.map((step) =>
        step.topic === 'explain'
          ? step
          : { ...step, found: shown.filter((f) => f.topic === step.topic).length },
      ),
      counts: count(faults),
      // A topic that nobody looked at before brings only new ones.
      fresh: findings.some((f) => f.fresh !== null) ? count(faults.filter((f) => f.fresh !== false)) : null,
      ideas: shown.length - faults.length,
      falseAlarms: findings.filter((f) => f.falseAlarm && !f.hidden).length,
      closed: row.closed,
      tokens: row.tokens,
      scheduled: row.scheduled,
      createdAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
    };
  }

  private shown(projectId: string, findings: readonly FindingRow[]): AnalysisFinding[] {
    const ids = findings.flatMap((f) => f.ticketId ?? []);
    const made = new Map(
      ids.length === 0
        ? []
        : this.db
            .select({ id: tickets.id, key: tickets.key, status: tickets.status })
            .from(tickets)
            .where(inArray(tickets.id, ids))
            .all()
            .map((t) => [t.id, t]),
    );
    const queued = new Set(this.deps.tickets.waitingToStart(projectId));
    return findings.map(
      ({ analysisId: _, mark: __, places: ___, ticketId, issueNumber, issueUrl, ...finding }) => {
        const task = ticketId === null ? undefined : made.get(ticketId);
        return {
          ...finding,
          sensitive: finding.area === 'security',
          task: task
            ? {
                ...task,
                status: task.status as TicketStatus,
                queued: queued.has(task.id),
                needsYou:
                  (task.status === 'in_progress' || task.status === 'review') &&
                  this.deps.runs.latestRunForTicket(task.id)?.status.kind === 'needs_you',
              }
            : null,
          issue: issueNumber === null ? null : { number: issueNumber, url: issueUrl ?? '' },
        };
      },
    );
  }

  view(projectId: string): AnalysesView {
    this.project(projectId);
    const last = StartAnalysisBody.safeParse(readProjectSettings(this.db, projectId).analysis);
    const rows = this.rows(projectId);
    const counted = new Map<number, Counted[]>(rows.map((row) => [row.id, []]));
    const found = this.db
      .select(COUNTED)
      .from(analysisFindings)
      .where(inArray(analysisFindings.analysisId, [...counted.keys()]))
      .all();
    for (const f of found) counted.get(f.analysisId)!.push(f);
    return {
      analyses: rows.map((row) => this.summary(row, counted.get(row.id))),
      canCompare: rows.some(
        ({ commit, steps }) =>
          commit !== null &&
          steps.some(({ topic, state }) => topic !== 'explain' && !isScanTopic(topic) && state === 'done'),
      ),
      agents: this.reader.agents(projectId),
      automatic: this.reader.automatic(projectId),
      settings: analysisSettings(this.db, projectId, this.timeZone),
      last: last.success
        ? {
            ...last.data,
            route: last.data.route && this.reader.offers(projectId, last.data.route) ? last.data.route : null,
          }
        : null,
    };
  }

  private rows(projectId: string): Row[] {
    return this.db
      .select()
      .from(analyses)
      .where(eq(analyses.projectId, projectId))
      .orderBy(desc(analyses.id))
      .all();
  }

  get(projectId: string, id: number): Analysis {
    const row = this.row(projectId, id);
    const findings = this.findings(id);
    return {
      ...this.summary(row, findings),
      findings: this.shown(projectId, findings),
      dayLimit: this.deps.tickets.dailyBudgetExhausted(projectId),
    };
  }

  // Starting and stopping

  settings(projectId: string): AnalysisSettingsView {
    this.project(projectId);
    return analysisSettings(this.db, projectId, this.timeZone);
  }

  updateSettings(projectId: string, input: unknown): AnalysisSettingsView {
    this.project(projectId);
    changeAnalysisSettings(this.db, projectId, input, this.timeZone);
    this.emit('change', projectId);
    return this.settings(projectId);
  }

  /** Starts what is due, also what was missed while core was stopped. */
  tick(now = new Date()): void {
    if (this.closing.signal.aborted) return;
    for (const { id, name } of dueAnalyses(this.db, this.timeZone, now)) {
      // One that is still going on is this one.
      if (this.rows(id)[0]?.state === 'running') continue;
      try {
        this.launch(id, this.scheduledChoice(id), true);
      } catch (error) {
        this.deps.notify?.(`analysis-start:${id}:${now.getTime()}`, {
          event: 'run_finished',
          title: `The analysis of ${name} could not start by itself`,
          body: (error as Error).message,
          priority: 'default',
          tags: ['x', 'emberline'],
          path: `/projects/${encodeURIComponent(id)}/analysis`,
        });
      }
    }
  }

  /** What the settings say, read by whom the person chose the last time. No agent starts on what is found. */
  private scheduledChoice(projectId: string): StartAnalysisBody {
    const { last, automatic, settings } = this.view(projectId);
    const possible = automatic === null ? [...SCAN_TOPICS] : [...SCAN_TOPICS, ...DEEP_TOPICS];
    return {
      topics: settings.topics ?? possible,
      explain: automatic !== null && (last?.explain ?? true),
      route: last?.route ?? null,
      scope: settings.scope,
    };
  }

  begin(projectId: string, input: unknown): AnalysisSummary {
    const choice = StartAnalysisBody.parse(input);
    const started = this.launch(projectId, choice, false);
    const topics = [...new Set(choice.topics)];
    writeProjectSettings(this.db, projectId, { analysis: { ...choice, topics } });
    return started;
  }

  private launch(projectId: string, input: StartAnalysisBody, scheduled: boolean): AnalysisSummary {
    const { topics, explain, route, scope } = StartAnalysisBody.parse(input);
    const wanted = [...new Set(topics)];
    this.project(projectId);
    const [latest, ...older] = this.rows(projectId);
    if (latest?.state === 'running')
      throw conflict('This project is being looked over already.', 'analysis_running');
    this.deps.assertMayStart?.();
    const explains = explain && wanted.some(isScanTopic);
    if (explains || wanted.some((topic) => !isScanTopic(topic))) {
      if (route && !this.reader.offers(projectId, route))
        throw conflict('This agent cannot read the project now. Choose another one.', 'agent_not_ready');
      if (!this.reader.automatic(projectId))
        throw conflict(
          'No agent is ready to read the project. Set one up in Settings, under Agents.',
          'no_agent_ready',
        );
    }
    const { maxFindings } = analysisSettings(this.db, projectId, this.timeZone);
    const step = (topic: Step): AnalysisStep => ({
      topic,
      ...(topic === 'explain' || isScanTopic(topic) ? {} : { limit: maxFindings }),
      state: 'waiting',
      found: 0,
      error: null,
      by: null,
    });
    const order: Step[] = [
      ...wanted.filter(isScanTopic),
      ...(explains ? (['explain'] as const) : []),
      ...wanted.filter((topic) => !isScanTopic(topic)),
    ];
    const row = this.db.transaction((tx) => {
      const old = older.slice(KEPT - 2).map((r) => r.id);
      if (old.length > 0) tx.delete(analyses).where(inArray(analyses.id, old)).run();
      return tx
        .insert(analyses)
        .values({ projectId, steps: order.map(step), route, scheduled, scope, createdAt: new Date() })
        .returning()
        .get();
    });
    this.emit('change', projectId);
    this.run(row.id);
    return this.summary(row);
  }

  stop(projectId: string, id: number): AnalysisSummary {
    const row = this.row(projectId, id);
    if (row.state !== 'running') return this.summary(row);
    const going = row.steps.filter((step) => step.state === 'running');
    const next = this.change(id, {
      state: 'stopped',
      finishedAt: new Date(),
      steps: row.steps.map((step) =>
        step.state === 'running' || step.state === 'waiting' ? { ...step, state: 'stopped' } : step,
      ),
    })!;
    for (const step of going) void cancelCommand(execIdOf(id, step.topic));
    return this.summary(next);
  }

  /** Does again what failed or was stopped. */
  retry(projectId: string, id: number): AnalysisSummary {
    const row = this.row(projectId, id);
    if (this.rows(projectId)[0]?.id !== id)
      throw conflict('There is a newer analysis of this project.', 'analysis_old');
    if (row.state === 'running') return this.summary(row);
    this.deps.assertMayStart?.();
    const again = (step: AnalysisStep) => step.state === 'failed' || step.state === 'stopped';
    if (!row.steps.some(again)) return this.summary(row);
    const next = this.change(id, {
      state: 'running',
      finishedAt: null,
      steps: row.steps.map((step) => (again(step) ? { ...step, state: 'waiting', error: null } : step)),
    })!;
    this.run(id);
    return this.summary(next);
  }

  // The work

  /** Null when it was deleted with its project. */
  private change(id: number, patch: Partial<Row>): Row | null {
    const row = this.db.update(analyses).set(patch).where(eq(analyses.id, id)).returning().get();
    if (row) this.emit('change', row.projectId);
    return row ?? null;
  }

  private now(id: number): Row | undefined {
    return this.db.select().from(analyses).where(eq(analyses.id, id)).get();
  }

  private setStep(id: number, topic: Step, patch: Partial<AnalysisStep>, tokens = 0): void {
    const row = this.now(id);
    if (row?.state !== 'running') {
      if (row && tokens > 0) this.change(id, { tokens: row.tokens + tokens });
      return;
    }
    this.change(id, {
      tokens: row.tokens + tokens,
      steps: row.steps.map((step) => (step.topic === topic ? { ...step, ...patch } : step)),
    });
  }

  private run(id: number): void {
    const row = this.now(id);
    if (!row) return;
    const turn = Symbol('analysis');
    this.turns.set(id, turn);
    const over = () =>
      this.closing.signal.aborted || this.turns.get(id) !== turn || this.now(id)?.state !== 'running';
    const lane = async (steps: Step[]) => {
      for (const topic of steps) {
        const step = this.now(id)?.steps.find((s) => s.topic === topic);
        if (step?.state === 'waiting' || step?.state === 'running') await this.step(id, topic, over);
      }
    };
    const steps = row.steps.map((step) => step.topic);
    const quick = (topic: Step) => topic === 'explain' || isScanTopic(topic);
    void Promise.all([lane(steps.filter(quick)), lane(steps.filter((topic) => !quick(topic)))])
      .then(() => {
        if (!over()) this.finish(id);
        if (this.turns.get(id) === turn) this.turns.delete(id);
      })
      .catch((error: unknown) => this.deps.log?.(`analysis ${id} failed`, error));
  }

  private async pause(): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(done, this.deps.retryMs ?? RETRY_MS);
      const signal = this.closing.signal;
      function done() {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      }
      signal.addEventListener('abort', done);
    });
  }

  private async step(id: number, topic: Step, over: () => boolean): Promise<void> {
    for (let tries = 1; ;) {
      if (over()) return;
      if (this.deps.ptyd.status !== 'connected') {
        await this.pause();
        continue;
      }
      // One that was started before a restart of core may still go on.
      await cancelCommand(execIdOf(id, topic));
      if (over()) return;
      const drops = this.drops;
      this.setStep(id, topic, { state: 'running' });
      try {
        await this.work(id, topic, () => over() || this.drops !== drops);
        return;
      } catch (error) {
        if (over()) return;
        const gone = this.drops !== drops || isRunnerGone(error);
        if (gone && tries++ < RUNNER_TRIES) {
          this.setStep(id, topic, { state: 'waiting' });
          await this.pause();
          continue;
        }
        if (!(error instanceof NobodyReads)) this.deps.log?.(`analysis ${id}: ${topic} failed`, error);
        const message = maskSecrets((error as Error).message, knownSecrets(this.db));
        const tokens = error instanceof NobodyReads ? error.tokens : 0;
        this.setStep(
          id,
          topic,
          { state: 'failed', error: clipText(stripControlChars(message), 500) },
          tokens,
        );
        return;
      }
    }
  }

  private async work(id: number, topic: Step, stopped: () => boolean): Promise<void> {
    const row = this.now(id)!;
    const cwd = this.project(row.projectId).path;
    // Before anything is read: what changes meanwhile is for the next one.
    if (row.commit === null) {
      const commit = await headOf(cwd);
      if (this.now(id)?.commit === null) this.change(id, { commit });
    }
    if (stopped()) throw new Error('The analysis was stopped.');
    const execId = execIdOf(id, topic);
    const { language } = getFactorySettings(this.db);
    const where: Where = {
      projectId: row.projectId,
      cwd,
      route: row.route,
      language: languageName(language),
      execId,
      stopped,
    };
    if (topic === 'explain') return this.explain(id, where);
    if (isScanTopic(topic)) {
      const by = SCANNER_NAMES[SCANNER_OF[topic]];
      this.setStep(id, topic, { by });
      const { looked, findings } = await scanProject(this.deps.scanners, topic, { cwd, execId, stopped });
      if (stopped()) throw new Error('The scan was stopped.');
      this.save(id, topic, by, findings);
      this.setStep(id, topic, { state: 'done', nothing: !looked });
      return;
    }
    await this.read(id, topic, where);
  }

  private async read(id: number, topic: DeepTopic, where: Where): Promise<void> {
    // Files that cannot be listed are left to the agent.
    const files = await projectFiles(where.cwd).catch(() => null);
    if (files?.length === 0) return this.setStep(id, topic, { state: 'done', nothing: true });
    const last = this.lastLook(where.projectId, id, topic);
    const before = last ? this.findings(last.id).filter((f) => f.topic === topic) : [];
    let changed: ChangedFile[] | null = null;
    if (this.now(id)?.scope === 'changes' && last?.commit) {
      changed = await changedSince(where.cwd, last.commit, last.createdAt);
      if (where.stopped()) throw new Error('The analysis was stopped.');
    }
    if (changed?.length === 0) {
      // The same files: what was found stays, and no agent is asked.
      this.save(id, topic, '', before);
      this.setStep(id, topic, { state: 'done', changed: 0 });
      return;
    }
    // What only an agent took for a false alarm may be reported: this one may see a hole there.
    const others = () =>
      this.findings(id).filter((f) => f.topic !== topic && !(f.falseAlarm && f.judge === 'agent'));
    const limit = this.now(id)?.steps.find((step) => step.topic === topic)?.limit ?? DEFAULT_LIMIT;
    const { answer, by, passed, local, tokens } = await this.reader.read(
      topic,
      before.map((f) => ({ id: f.id, problem: f.problem, file: f.file, hidden: !stands(f) })),
      others(),
      where,
      limit,
      changed,
    );
    if (where.stopped()) throw new Error('The analysis was stopped.');
    const used = new Set<number>();
    // By now the scans may have found more.
    const known = local ? others() : [];
    // The same words for the same file say nothing new, whatever the line.
    const told = answer.findings.filter(
      (f, i, all) =>
        all.findIndex((o) => o.problem === f.problem && o.file === f.file) === i &&
        // A small model says the same under every topic, whatever it was told.
        !(f.line && known.some((o) => o.line === f.line && o.file === placeIn(where.cwd, f.file))),
    );
    let added = 0;
    const found = told.flatMap((f): FoundThing[] => {
      const again = before.find((b) => b.id === f.earlier && !used.has(b.id));
      if (again) used.add(again.id);
      else if (++added > limit) return [];
      const file = placeIn(where.cwd, f.file);
      return [
        {
          // An idea can wait, whatever the agent makes of it.
          level: topic === 'ideas' ? 'minor' : f.level,
          problem: f.problem,
          fix: f.fix,
          why: f.why,
          file,
          line: file && f.line && f.line > 0 ? Math.trunc(f.line) : null,
          detail: '',
          mark: again?.mark ?? `${topic}:${crypto.randomUUID()}`,
          places: null,
        },
      ];
    });
    // What it was asked about and said nothing of stays; those hidden stay hidden.
    const kept = before.filter((b) => !used.has(b.id) && !answer.fixed.includes(b.id));
    this.save(id, topic, by, [...found, ...kept].sort(byLevel));
    this.setStep(
      id,
      topic,
      { state: 'done', by, passed: this.passed(passed), changed: changed?.length },
      tokens,
    );
  }

  private passed(passed: readonly PassedOver[]): PassedOver[] | undefined {
    if (passed.length === 0) return undefined;
    const known = knownSecrets(this.db);
    return passed.map(({ name, why }) => ({
      name,
      why: clipText(stripControlChars(maskSecrets(why, known)), 500),
    }));
  }

  private async explain(id: number, where: Where): Promise<void> {
    const found = this.findings(id)
      .filter((f) => isScanTopic(f.topic) && !f.hidden && !(f.falseAlarm && f.judge === 'person'))
      // Those not judged yet come first when there are too many.
      .sort((a, b) => Number(a.falseAlarm) - Number(b.falseAlarm))
      .slice(0, EXPLAINED);
    if (found.length === 0) return this.setStep(id, 'explain', { state: 'done', nothing: true });
    const { answer, by, passed, tokens } = await this.reader.explain(
      found.map(({ id, level, problem, why, file, line, detail }) => ({
        id,
        level,
        problem,
        why,
        file: file && line ? `${file}:${line}` : file,
        detail,
      })),
      where,
    );
    if (where.stopped()) throw new Error('The analysis was stopped.');
    const clean = this.cleaner();
    this.db.transaction((tx) => {
      for (const { id: finding, level, problem, fix, why, falseAlarm, reason } of answer) {
        if (!found.some((f) => f.id === finding)) continue;
        // As it is now: the person may have judged it meanwhile.
        const now = tx.select().from(analysisFindings).where(eq(analysisFindings.id, finding)).get();
        if (!now) continue;
        const { topic } = now;
        const harmless = falseAlarm && reason !== null && topic !== 'packages';
        const secret = maybeSecret(now);
        const verdict: Partial<FindingRow> =
          now.judge === 'person'
            ? {}
            : {
                falseAlarm: harmless && !secret,
                judge: harmless ? 'agent' : null,
                // Never the agent's own words about a key: they may quote it.
                alarmReason: harmless ? (secret ? NO_REAL_KEY : clean(reason)) : null,
              };
        // The scanner's own words name the package and its new version, and never say that a key is harmless.
        tx.update(analysisFindings)
          .set({
            level,
            ...verdict,
            ...(topic === 'code' ? { problem: clean(problem), fix: clean(fix) } : {}),
            ...(topic === 'keys' ? {} : { why: clean(why) }),
          })
          .where(eq(analysisFindings.id, finding))
          .run();
      }
    });
    this.setStep(id, 'explain', { state: 'done', by, passed: this.passed(passed) }, tokens);
  }

  private cleaner(): (text: string) => string {
    const known = knownSecrets(this.db);
    return (text) => stripControlChars(maskSecrets(text, known), '\n');
  }

  /** The findings of the last analysis before this one that looked at this; null when none did. */
  private before(projectId: string, id: number, topic: AnalysisTopic): FindingRow[] | null {
    const row = this.lastLook(projectId, id, topic);
    return row ? this.findings(row.id).filter((f) => f.topic === topic) : null;
  }

  private lastLook(projectId: string, id: number, topic: AnalysisTopic): Row | undefined {
    return this.db
      .select()
      .from(analyses)
      .where(and(eq(analyses.projectId, projectId), lt(analyses.id, id)))
      .orderBy(desc(analyses.id))
      .all()
      .find((r) => r.steps.some((step) => step.topic === topic && step.state === 'done'));
  }

  /** Stores what one step found. What the person did with the same finding before still holds. */
  private save(id: number, topic: AnalysisTopic, by: string, found: readonly FoundThing[]): void {
    const { projectId } = this.now(id)!;
    const last = this.before(projectId, id, topic);
    const before = new Map((last ?? []).map((f) => [f.mark, f]));
    // A scanner's warning may be missing in one report and stand in the next: that one is not new.
    const met = new Set(
      this.db
        .selectDistinct({ mark: analysisFindings.mark })
        .from(analysisFindings)
        .innerJoin(analyses, eq(analyses.id, analysisFindings.analysisId))
        .where(and(eq(analyses.projectId, projectId), lt(analyses.id, id), eq(analysisFindings.topic, topic)))
        .all()
        .map((f) => f.mark),
    );
    const clean = this.cleaner();
    this.db.transaction((tx) => {
      tx.delete(analysisFindings)
        .where(and(eq(analysisFindings.analysisId, id), eq(analysisFindings.topic, topic)))
        .run();
      for (const f of found) {
        const known = before.get(f.mark);
        // A new place in the same file may be a real hole, so what was said of the others does not cover it.
        const covered =
          known !== undefined &&
          (!known.falseAlarm || known.places === null || f.places === null || f.places <= known.places);
        // A finished task did not help if it is found again, so there may be another one.
        const ticket = known?.ticketId
          ? tx.select({ status: tickets.status }).from(tickets).where(eq(tickets.id, known.ticketId)).get()
          : undefined;
        tx.insert(analysisFindings)
          .values({
            analysisId: id,
            topic,
            area: isScanTopic(topic) ? 'security' : topic,
            level: f.level,
            problem: clean(f.problem),
            fix: clean(f.fix),
            why: clean(f.why),
            file: f.file,
            line: f.line,
            detail: clean(f.detail),
            by: f.by ?? by,
            mark: f.mark,
            fresh: last === null ? null : !met.has(f.mark),
            hidden: known?.hidden ?? false,
            leftReason: known?.leftReason ?? null,
            places: f.places,
            ...(covered
              ? { falseAlarm: known.falseAlarm, judge: known.judge, alarmReason: known.alarmReason }
              : {}),
            ticketId: ticket && ticket.status !== 'done' ? known!.ticketId : null,
            issueNumber: known?.issueNumber ?? null,
            issueUrl: known?.issueUrl ?? null,
          })
          .run();
      }
    });
  }

  private finish(id: number): void {
    const row = this.now(id);
    if (!row || row.steps.some((step) => step.state === 'waiting' || step.state === 'running')) return;
    const marks = new Set(this.findings(id).map((f) => f.mark));
    let closed: number | null = null;
    for (const { topic, state } of row.steps) {
      if (topic === 'explain' || state !== 'done') continue;
      const before = this.before(row.projectId, id, topic);
      if (before) closed = (closed ?? 0) + before.filter((f) => stands(f) && !marks.has(f.mark)).length;
    }
    const over = this.change(id, { state: 'done', finishedAt: new Date(), closed });
    if (!over) return;
    if (over.scheduled) this.tellNew(over);
    else this.tell(over, this.startWork(over));
  }

  /** One that started by itself tells only what the person has not heard yet. */
  private tellNew(row: Row): void {
    if (row.steps.every((step) => step.state === 'failed')) return this.tell(row, '');
    const fresh = this.counted(row.id).filter((f) => stands(f) && f.fresh !== false);
    if (fresh.length === 0) return;
    this.tell(
      row,
      newThings(fresh.length),
      fresh.some((f) => f.level === 'urgent'),
    );
  }

  /** Agents start on what the person chose before the analysis: how that went, in a sentence. */
  private startWork({ id, projectId }: Row): string {
    const chosen = StartAnalysisBody.safeParse(readProjectSettings(this.db, projectId).analysis).data;
    const levels = FINDING_LEVELS.slice(0, START_WORK.indexOf(chosen?.startWork ?? 'none'));
    const wanted = this.findings(id).filter(
      (f) => stands(f) && isFault(f) && f.ticketId === null && levels.includes(f.level),
    );
    if (wanted.length === 0) return '';
    try {
      this.deps.tickets.assertMayStart(projectId);
    } catch {
      return 'No agent could start on it. Open the report to try again.';
    }
    void this.makeTasks(projectId, wanted, true).catch((error: unknown) =>
      this.deps.log?.('starting on the findings failed', error),
    );
    return wanted.length === 1
      ? 'An agent starts on 1 finding.'
      : `Agents start on ${wanted.length} findings.`;
  }

  private tell(row: Row, work: string, urgent?: boolean): void {
    const { counts, fresh, steps } = this.summary(row);
    const { name } = this.project(row.projectId);
    const all = counts.urgent + counts.important + counts.minor;
    const failed = steps.every((step) => step.state === 'failed');
    const found =
      fresh && counts.urgent === 0
        ? newThings(fresh.urgent + fresh.important + fresh.minor)
        : counts.urgent === 1
          ? 'One thing is urgent.'
          : counts.urgent > 1
            ? `${counts.urgent} things are urgent.`
            : all > 0
              ? 'Nothing is urgent.'
              : 'No problem was found.';
    this.deps.notify?.(`analysis:${row.id}:${row.finishedAt?.getTime()}`, {
      event: 'run_finished',
      title: failed ? `The analysis of ${name} did not work` : `The analysis of ${name} is finished`,
      body: failed ? 'Open it to see why, and try it again.' : work || found,
      priority: (urgent ?? counts.urgent > 0) ? 'high' : 'default',
      tags: [failed ? 'x' : 'white_check_mark', 'emberline'],
      path: `/projects/${encodeURIComponent(row.projectId)}/analysis?report=${row.id}`,
    });
  }

  // What becomes of a finding

  private finding(projectId: string, id: number, finding: number): FindingRow {
    this.row(projectId, id);
    const row = this.db.select().from(analysisFindings).where(eq(analysisFindings.id, finding)).get();
    if (row?.analysisId !== id) throw notFound('This finding does not exist any more.');
    return row;
  }

  /** Also in the later reports that have it, for a person may still have an older one open. */
  private setFinding(
    projectId: string,
    { analysisId, mark, places }: FindingRow,
    patch: Partial<FindingRow>,
  ): void {
    const reports = this.db
      .select({ id: analyses.id })
      .from(analyses)
      .where(and(eq(analyses.projectId, projectId), gte(analyses.id, analysisId)));
    this.db
      .update(analysisFindings)
      .set(patch)
      .where(
        and(
          eq(analysisFindings.mark, mark),
          inArray(analysisFindings.analysisId, reports),
          // A later report may know of more places than the person saw.
          patch.falseAlarm && places !== null
            ? or(isNull(analysisFindings.places), lte(analysisFindings.places, places))
            : undefined,
        ),
      )
      .run();
    this.emit('change', projectId);
  }

  update(projectId: string, id: number, finding: number, input: unknown): Analysis {
    const change = UpdateFindingBody.parse(input);
    const row = this.finding(projectId, id, finding);
    this.setFinding(
      projectId,
      row,
      'hidden' in change
        ? { hidden: change.hidden, leftReason: (change.hidden && change.reason) || null }
        : { ...change, judge: 'person' },
    );
    // An agent that waits for its turn has nothing to fix there.
    if (('hidden' in change ? change.hidden : change.falseAlarm) && row.ticketId)
      this.deps.tickets.leaveUnstarted(projectId, [row.ticketId]);
    return this.get(projectId, id);
  }

  /** What a task or an issue says, in the language of the interface. */
  private words(f: FindingRow): { title: string; body: string } {
    const { say } = speakerOf(this.db);
    const place = f.file && `\`${f.file}${f.line ? `:${f.line}` : ''}\``;
    return {
      title: clipText(say(f.problem).replace(/\.$/, ''), 200),
      body: [
        say(f.fix),
        say(f.why),
        [place, `${f.by}${f.detail ? `: ${f.detail}` : ''}`].filter(Boolean).join('\n'),
      ].join('\n\n'),
    };
  }

  async createTasks(projectId: string, id: number, input: unknown): Promise<Analysis> {
    const { findings, start } = FindingTasksBody.parse(input);
    // One may have become a false alarm since the page was loaded.
    const wanted = findings.map((finding) => this.finding(projectId, id, finding)).filter(stands);
    await this.makeTasks(projectId, wanted, start);
    return this.get(projectId, id);
  }

  /** One task for each finding, the most urgent first. One that has a task already keeps it. */
  private async makeTasks(projectId: string, wanted: readonly FindingRow[], start: boolean): Promise<void> {
    // Refused before anything is made.
    if (start) this.deps.tickets.assertMayStart(projectId);
    const ids = [...wanted].sort(byLevel).map((f) => {
      if (f.ticketId && this.deps.tickets.find(f.ticketId)) return f.ticketId;
      const ticket = this.deps.tickets.create(projectId, {
        ...this.words(f),
        priority: PRIORITY[f.level],
        ...(f.area === 'ui' ? { persona: 'ui_ux' } : {}),
      });
      this.setFinding(projectId, f, { ticketId: ticket.id });
      return ticket.id;
    });
    if (!start) return;
    // What fits starts now, and the others in turn.
    try {
      await this.deps.tickets.startTogether(projectId, ids);
    } finally {
      this.emit('change', projectId);
    }
  }

  /** What waits for its turn does not start; what an agent works on goes on. */
  leaveUnstarted(projectId: string, id: number): Analysis {
    this.row(projectId, id);
    this.deps.tickets.leaveUnstarted(
      projectId,
      this.findings(id).flatMap((f) => f.ticketId ?? []),
    );
    return this.get(projectId, id);
  }

  /** Whether an issue can be opened, and who would read it. */
  async issues(projectId: string): Promise<AnalysisIssues> {
    this.project(projectId);
    const none = { provider: null, public: null };
    try {
      const target = await this.deps.forge.projectRemote(projectId);
      if (target.remote.provider === 'azure') return none;
      const isPublic = await this.deps.forge.issues.isPublic(target).catch(() => null);
      return { provider: PROVIDERS[target.remote.provider], public: isPublic };
    } catch (error) {
      if (error instanceof HttpError) return none;
      throw error;
    }
  }

  createIssue(projectId: string, id: number, finding: number, input: unknown): Promise<Analysis> {
    // One after the other: a second press at the same moment sees the issue of the first one.
    return this.opening.run(String(finding), () => this.openIssue(projectId, id, finding, input));
  }

  private async openIssue(projectId: string, id: number, finding: number, input: unknown): Promise<Analysis> {
    const { publicOk } = FindingIssueBody.parse(input ?? {});
    const f = this.finding(projectId, id, finding);
    if (f.issueNumber !== null) return this.get(projectId, id);
    const target = await this.deps.forge.projectRemote(projectId);
    if (f.area === 'security' && !publicOk) {
      // Not known counts as public.
      const isPublic = await this.deps.forge.issues.isPublic(target).catch(() => null);
      if (isPublic !== false)
        throw conflict(
          'Everyone can read the issues of this repository, so this would tell strangers of a security hole.',
          'issue_public',
        );
    }
    const issue = await this.deps.forge.issues.create(target, this.words(f));
    this.setFinding(projectId, f, { issueNumber: issue.number, issueUrl: issue.url });
    return this.get(projectId, id);
  }
}

const PROVIDERS = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea' } as const;

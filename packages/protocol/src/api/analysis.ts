/** API contracts: looking a whole project over (`/api/projects/:id/analyses`), with scanners and with an agent. */
import { z } from 'zod';
import { AssistantRoute } from './assistant-route.js';
import { AgentId } from './runs.js';
import { TicketStatus } from './tickets.js';

/** Programs that look for known problems: no model, no tokens. */
export const SCAN_TOPICS = ['packages', 'keys', 'code'] as const;
/** What an agent looks for while it reads the project. */
export const DEEP_TOPICS = ['security', 'bugs', 'ui', 'speed', 'ideas'] as const;

export const ScanTopic = z.enum(SCAN_TOPICS);
export type ScanTopic = z.infer<typeof ScanTopic>;
export const DeepTopic = z.enum(DEEP_TOPICS);
export type DeepTopic = z.infer<typeof DeepTopic>;
export const AnalysisTopic = z.enum([...SCAN_TOPICS, ...DEEP_TOPICS]);
export type AnalysisTopic = z.infer<typeof AnalysisTopic>;

export const isScanTopic = (topic: string): topic is ScanTopic =>
  (SCAN_TOPICS as readonly string[]).includes(topic);

/** How the report sorts what was found. */
export const AnalysisArea = DeepTopic;
export type AnalysisArea = DeepTopic;

/** Most urgent first. */
export const FINDING_LEVELS = ['urgent', 'important', 'minor'] as const;
export const FindingLevel = z.enum(FINDING_LEVELS);
export type FindingLevel = z.infer<typeof FindingLevel>;

/** An agent that was asked first and could not do it. */
export const PassedOver = z.object({
  /** The agent and its model. */
  name: z.string(),
  why: z.string(),
});
export type PassedOver = z.infer<typeof PassedOver>;

export const AnalysisStep = z.object({
  /** `explain`: an agent puts what the scanners found into plain words. */
  topic: z.union([AnalysisTopic, z.literal('explain')]),
  /** How many new findings an agent may write for the topic; absent for scans and in older reports. */
  limit: z.number().int().positive().optional(),
  /** It looked only at what changed since the analysis before: in so many files. Absent: at everything. */
  changed: z.number().int().nonnegative().optional(),
  state: z.enum(['waiting', 'running', 'done', 'failed', 'stopped']),
  found: z.number().int().nonnegative(),
  /** There was nothing to look at, such as a project without packages. */
  nothing: z.boolean().optional(),
  error: z.string().nullable(),
  /** The scanner, or the agent and its model. */
  by: z.string().nullable(),
  /** In whose place `by` did it, in the order they were asked. */
  passed: z.array(PassedOver).optional(),
});
export type AnalysisStep = z.infer<typeof AnalysisStep>;

export const AnalysisFinding = z.object({
  id: z.number().int(),
  topic: AnalysisTopic,
  area: AnalysisArea,
  level: FindingLevel,
  /** One sentence each: what is wrong, and what to do. */
  problem: z.string(),
  fix: z.string(),
  why: z.string(),
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  /** What the scanner calls it, for those who want to look it up. */
  detail: z.string(),
  by: z.string(),
  /** Telling strangers of it would help an attacker. */
  sensitive: z.boolean(),
  /** The person leaves it as it is: it is listed apart, does not count, and no agent starts on it. */
  hidden: z.boolean(),
  /** Why, in the person's words. */
  leftReason: z.string().nullable(),
  /** No analysis before this one had it; null when none before looked at its topic. */
  fresh: z.boolean().nullable(),
  /** What it warns of cannot happen here: it is listed apart, does not count, and no agent starts on it. */
  falseAlarm: z.boolean(),
  /** Who said whether it is one; what a person said holds in later analyses. Null: nobody did. */
  judge: z.enum(['agent', 'person']).nullable(),
  /** Why the agent takes it for a false alarm. It only advises where a real key may be at stake. */
  alarmReason: z.string().nullable(),
  task: z
    .object({
      id: z.string(),
      key: z.string(),
      status: TicketStatus,
      /** It starts by itself once there is room for it. */
      queued: z.boolean(),
      /** Its agent failed, asks something, or cannot go on alone. */
      needsYou: z.boolean(),
    })
    .nullable(),
  issue: z.object({ number: z.number().int(), url: z.string() }).nullable(),
});
export type AnalysisFinding = z.infer<typeof AnalysisFinding>;

export const FindingCounts = z.object({ urgent: z.number(), important: z.number(), minor: z.number() });
export type FindingCounts = z.infer<typeof FindingCounts>;

export const AnalysisSummary = z.object({
  id: z.number().int(),
  state: z.enum(['running', 'done', 'stopped']),
  steps: z.array(AnalysisStep),
  /** Without the ones left as they are, the false alarms and the ideas. */
  counts: FindingCounts,
  /** Those of `counts` that no analysis before had; null when there is nothing to compare with. */
  fresh: FindingCounts.nullable(),
  /** Ideas are no faults, so they are counted apart. */
  ideas: z.number().int().nonnegative(),
  falseAlarms: z.number().int().nonnegative(),
  /** Findings of the analysis before that are gone; null when nothing was looked at before. */
  closed: z.number().int().nonnegative().nullable(),
  /** What the agents used; 0 when only scanners ran. */
  tokens: z.number().int().nonnegative(),
  /** It started by itself, at the time set in the project's settings. */
  scheduled: z.boolean(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type AnalysisSummary = z.infer<typeof AnalysisSummary>;

export const Analysis = AnalysisSummary.extend({
  findings: z.array(AnalysisFinding),
  /** No more agents start by themselves in this project today: its limit for a day is reached. */
  dayLimit: z.boolean(),
});
export type Analysis = z.infer<typeof Analysis>;

/** Which findings agents start on by themselves once the analysis is done; each one holds those before it. */
export const START_WORK = ['none', 'urgent', 'important', 'all'] as const;
export const StartWork = z.enum(START_WORK);
export type StartWork = z.infer<typeof StartWork>;

/** How much an agent reads: what changed since the last analysis, or everything. The scans look at everything. */
export const ANALYSIS_SCOPES = ['changes', 'full'] as const;
export const AnalysisScope = z.enum(ANALYSIS_SCOPES);
export type AnalysisScope = z.infer<typeof AnalysisScope>;

export const StartAnalysisBody = z.object({
  topics: z.array(AnalysisTopic).min(1).max(AnalysisTopic.options.length),
  /** An agent explains what the scanners found. */
  explain: z.boolean().default(false),
  /** Who reads the project; null: Emberline chooses. */
  route: AssistantRoute.nullable().default(null),
  startWork: StartWork.default('none'),
  /** Without an analysis before, everything is read. */
  scope: AnalysisScope.default('changes'),
});
export type StartAnalysisBody = z.input<typeof StartAnalysisBody>;

export const MAX_FINDING_LIMIT = 50;
export const AnalysisSettings = z.object({
  /** It starts by itself, at the times of `cron`. */
  scheduled: z.boolean(),
  cron: z.string().trim().min(1).max(100),
  /** What one that starts by itself looks for; null: everything the agents and scanners can do. */
  topics: z.array(AnalysisTopic).min(1).max(AnalysisTopic.options.length).nullable(),
  /** How many new findings an agent may write for each topic. */
  maxFindings: z.number().int().min(1).max(MAX_FINDING_LIMIT),
  /** How much one that starts by itself reads. */
  scope: AnalysisScope,
});
export type AnalysisSettings = z.infer<typeof AnalysisSettings>;

/** `/api/projects/:id/analysis-settings` */
export const UpdateAnalysisSettingsBody = AnalysisSettings.partial().strict();
export type UpdateAnalysisSettingsBody = z.input<typeof UpdateAnalysisSettingsBody>;

export const AnalysisSettingsView = AnalysisSettings.extend({
  /** When the next one starts by itself; null while that is off. */
  nextAt: z.string().nullable(),
  timeZone: z.string(),
});
export type AnalysisSettingsView = z.infer<typeof AnalysisSettingsView>;

export const AnalysesView = z.object({
  /** Newest first. */
  analyses: z.array(AnalysisSummary),
  /** The agents that can read a project now. */
  agents: z.array(
    z.object({ agent: AgentId, models: z.array(z.object({ id: z.string(), label: z.string() })) }),
  ),
  /** Who reads it when nobody is chosen; null when no agent can. */
  automatic: z.string().nullable(),
  settings: AnalysisSettingsView,
  /** An analysis before this one tells where the changes begin. */
  canCompare: z.boolean(),
  /** What was chosen the last time; null before the first. */
  last: z
    .object({
      topics: z.array(AnalysisTopic),
      explain: z.boolean(),
      route: AssistantRoute.nullable(),
      startWork: StartWork,
      scope: AnalysisScope,
    })
    .nullable(),
});
export type AnalysesView = z.infer<typeof AnalysesView>;

/** Whether findings can become issues, and who would read them there. */
export const AnalysisIssues = z.object({
  /** The name of the Git server; null when the project is connected to none that has issues. */
  provider: z.string().nullable(),
  /** Null when it is not known. */
  public: z.boolean().nullable(),
});
export type AnalysisIssues = z.infer<typeof AnalysisIssues>;

export const FindingTasksBody = z.object({
  findings: z.array(z.number().int()).min(1).max(1_000),
  /** Agents start on them: as many at a time as the project allows, the others in turn. */
  start: z.boolean().default(false),
});
export type FindingTasksBody = z.input<typeof FindingTasksBody>;

export const FindingIssueBody = z.object({
  /** The person was told that everyone can read it there. */
  publicOk: z.boolean().default(false),
});
export type FindingIssueBody = z.input<typeof FindingIssueBody>;

/** One of the two. */
export const UpdateFindingBody = z.union([
  z.strictObject({ hidden: z.boolean(), reason: z.string().trim().max(300).optional() }),
  z.strictObject({ falseAlarm: z.boolean() }),
]);
export type UpdateFindingBody = z.input<typeof UpdateFindingBody>;

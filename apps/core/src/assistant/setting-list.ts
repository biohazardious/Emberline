/**
 * The settings the assistant can change by name: what each does in plain words, so that a wish finds its
 * setting, how a value is read, and how it is saved. What is not here cannot be changed from the chat:
 * nothing that gives agents more access, the password, and restoring a backup among it.
 */
import {
  type AssistantSettingId,
  AgentId,
  CommitIdentity,
  type FactorySettings,
  LANGUAGES,
  MAX_CONCURRENCY,
  MAX_KEPT_BACKUPS,
  type NotificationSettings,
  type ProjectGateOverrides,
  PROVIDER_REGISTRY,
  COST_LIMIT_MAX,
  COST_LIMIT_MIN,
  TOKEN_LIMIT_MAX,
  TOKEN_LIMIT_MIN,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { BackupService } from '../backups/service.js';
import { notificationsMuted, readRepositorySettings, writeProjectSettings } from '../db/project-settings.js';
import { projects } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { saveFactorySettings, type SaveSettingsDeps } from '../factory/save-settings.js';
import { projectLimits, readProjectLimits, writeProjectLimits } from '../factory/project-limits.js';
import { getFactorySettings, readProjectGates } from '../factory/settings.js';
import type { GitPageService } from '../git-page/service.js';
import type { NotificationService } from '../notifications/service.js';
import type { RepositoryService } from '../repository/service.js';
import type { TicketService } from '../tickets/service.js';
import type { UpdateService } from '../updates/service.js';
import type { CostService } from '../usage/costs.js';
import { readTokenLimit, writeTokenLimit } from '../usage/token-limit.js';
import { readAssistantSettings, updateAssistantSettings } from './settings.js';

export interface SettingServices extends SaveSettingsDeps {
  tickets: TicketService;
  notifications: NotificationService;
  backups: BackupService;
  repository: RepositoryService;
  gitPage: GitPageService;
  updates: UpdateService;
  costs: CostService;
}

export interface SettingContext extends SettingServices {
  /** The agents that can start work now. */
  readyAgents: () => AgentId[];
  /** Merging was switched here: what the person said before about single requests gives way. */
  mergeSwitched: (projectId: string | null, on: boolean) => void;
}

export interface Setting {
  /** For the model: what it does, and which wishes mean it. */
  about: string;
  /** For the model: the values it takes. */
  values: string;
  /** The value is told apart by its capitals too. */
  exact?: boolean;
  /** The value in Emberline's own spelling; undefined when it is none. Told in lower case. */
  parse: (said: string, c: SettingContext) => string | undefined;
  /** `projectId` is null for the value that holds everywhere. */
  read: (c: SettingContext, projectId: string | null) => string;
  /** Why this value cannot be set now, in words for the person. */
  refuse?: (c: SettingContext, value: string, projectId: string | null) => string | null;
  save: (c: SettingContext, value: string, projectId: string | null, timeZone: string | null) => unknown;
  /** The projects whose own value differs from this one; saving for all replaces them. */
  differing?: (c: SettingContext, value: string) => string[];
}

type Rules = Pick<Setting, 'values' | 'parse'>;

const word = (on: boolean): string => (on ? 'on' : 'off');
const ON = new Set(['on', 'true', 'yes', 'enabled', 'enable', '1']);
const OFF = new Set(['off', 'false', 'no', 'disabled', 'disable', '0']);
const SWITCH: Rules = {
  values: 'on, off',
  parse: (said) => (ON.has(said) ? 'on' : OFF.has(said) ? 'off' : undefined),
};
const oneOf = (names: readonly string[], also: Record<string, string> = {}): Rules => ({
  values: names.join(', '),
  parse: (said) => (names.includes(said) ? said : also[said]),
});
const number = (min: number, max: number, none = false, whole = true): Rules => ({
  values: `${min} to ${max}${none ? ', or none for no limit' : ''}`,
  parse: (said) => {
    if (none && ['none', 'off', 'unlimited', 'no limit'].includes(said)) return 'none';
    const found = /^(\d+(?:\.\d+)?)\s*([km]?)$/.exec(said.replaceAll(/[,_]/g, ''));
    if (!found) return undefined;
    const n = Number(found[1]) * ({ k: 1_000, m: 1_000_000 }[found[2]!] ?? 1);
    return n >= min && n <= max && (!whole || Number.isInteger(n)) ? String(n) : undefined;
  },
});

const CLOCK = String.raw`(\d{1,2})(?:[:.](\d{2}))?`;
const clock = (hour: string | undefined, minute = '00'): string | undefined =>
  Number(hour) < 24 && Number(minute) < 60 ? `${hour!.padStart(2, '0')}:${minute}` : undefined;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** A setting of the whole of Emberline that is one field of the factory's settings. */
const switched = (
  key: {
    [K in keyof FactorySettings]-?: FactorySettings[K] extends boolean ? K : never;
  }[keyof FactorySettings],
  about: string,
): Setting => ({
  about,
  ...SWITCH,
  read: ({ db }) => word(getFactorySettings(db)[key]),
  save: (c, value) => saveFactorySettings(c, { [key]: value === 'on' }),
});
const counted = (key: 'maxTicketDepth' | 'buildOutputsQuotaGb', about: string, rules: Rules): Setting => ({
  about,
  ...rules,
  read: ({ db }) => String(getFactorySettings(db)[key]),
  save: (c, value) => saveFactorySettings(c, { [key]: Number(value) }),
});
const atLimit = (key: 'newRuns' | 'inFlight' | 'failed', about: string): Setting => ({
  about,
  ...oneOf(['wait', 'fallback']),
  read: ({ db }) => getFactorySettings(db).quotaPolicy[key],
  save: (c, value) => saveFactorySettings(c, { quotaPolicy: { [key]: value as 'wait' | 'fallback' } }),
});
const event = (
  key:
    'onWaitingInput' | 'onRunFinished' | 'onRateLimited' | 'onQuotaResumed' | 'onGitEvents' | 'onNewVersion',
  about: string,
): Setting => ({
  about,
  ...SWITCH,
  read: ({ notifications }) => word(notifications.getSettings()[key]),
  save: ({ notifications }, value) => notifications.updateSettings({ [key]: value === 'on' }),
});

const projectIds = ({ db }: SettingContext): string[] =>
  db
    .select({ id: projects.id })
    .from(projects)
    .all()
    .map((p) => p.id);

/** A rule that holds everywhere, where a project has no value of its own. */
const gate = (key: keyof ProjectGateOverrides, about: string, then?: Setting['save']): Setting => ({
  about,
  ...SWITCH,
  read: ({ db }, projectId) =>
    word(
      (projectId === null ? undefined : readProjectGates(db, projectId)[key]) ?? getFactorySettings(db)[key],
    ),
  differing: (c, value) =>
    projectIds(c).filter((id) => (readProjectGates(c.db, id)[key] ?? value === 'on') !== (value === 'on')),
  save: (c, value, projectId, timeZone) => {
    const on = value === 'on';
    if (projectId !== null)
      writeProjectSettings(c.db, projectId, { gates: { ...readProjectGates(c.db, projectId), [key]: on } });
    else {
      saveFactorySettings(c, { [key]: on });
      // For all projects means those with a value of their own too.
      for (const id of projectIds(c)) {
        const { [key]: own, ...gates } = readProjectGates(c.db, id);
        if (own !== undefined) writeProjectSettings(c.db, id, { gates });
      }
    }
    then?.(c, value, projectId, timeZone);
  },
});

/** How much goes on by itself, where a project has no number of its own. */
const limit = (key: 'sameTime' | 'perDay', about: string, rules: Rules): Setting => {
  const said = (n: number) => (key === 'perDay' && n === 0 ? 'none' : String(n));
  const general = {
    sameTime: 'maxParallelTicketsPerProject',
    perDay: 'maxAutoRunsPerProjectPerDay',
  } as const;
  return {
    about,
    ...rules,
    read: ({ db }, projectId) =>
      said(projectId === null ? getFactorySettings(db)[general[key]] : projectLimits(db, projectId)[key]),
    differing: (c, value) =>
      projectIds(c).filter((id) => {
        const own = readProjectLimits(c.db, id)[key];
        return own !== null && said(own) !== value;
      }),
    save: (c, value, projectId) => {
      const n = value === 'none' ? 0 : Number(value);
      if (projectId !== null) return writeProjectLimits(c.db, projectId, { [key]: n });
      saveFactorySettings(c, { [general[key]]: n });
      for (const id of projectIds(c))
        if (readProjectLimits(c.db, id)[key] !== null) writeProjectLimits(c.db, id, { [key]: null });
    },
  };
};

const quietText = ({ enabled, from, to }: NotificationSettings['quietHours']): string =>
  enabled ? `${from}-${to}` : 'off';

export const SETTINGS: Record<AssistantSettingId, Setting> = {
  language: {
    about: 'the language of the interface and notifications',
    ...oneOf(
      LANGUAGES.map((l) => l.id),
      Object.fromEntries([
        ...LANGUAGES.map((l) => [l.label.toLowerCase(), l.id]),
        ['english', 'en'],
        ['turkish', 'tr'],
        ['türkçe', 'tr'],
      ]),
    ),
    read: ({ db }) => getFactorySettings(db).language,
    save: (c, value) => saveFactorySettings(c, { language: value as FactorySettings['language'] }),
  },
  theme: {
    about: 'dark or light colors, or system: like each device',
    ...oneOf(['dark', 'light', 'system']),
    read: ({ db }) => getFactorySettings(db).theme,
    save: (c, value) => saveFactorySettings(c, { theme: value as FactorySettings['theme'] }),
  },
  default_agent: {
    about: 'the agent for new tasks; the personas that used the old one move with it',
    values: 'an agent that can work now',
    parse: (said, c) =>
      c.readyAgents().find((id) => [id, PROVIDER_REGISTRY[id].shortLabel.toLowerCase()].includes(said)),
    read: ({ db }) => getFactorySettings(db).defaultAgent,
    save: (c, value) => saveFactorySettings(c, { defaultAgent: AgentId.parse(value) }),
  },
  merge: gate(
    'mergeWhenChecksPass',
    'on: finished work goes into main by itself once its checks pass. off: it waits until the person has looked at it and merges it. "Don\'t commit, merge or change my project before I say so", "always ask me first" mean off; "you don\'t need to ask me", "just finish it" mean on',
    (c, value, projectId) => c.mergeSwitched(projectId, value === 'on'),
  ),
  second_review: gate(
    'crossProviderCritic',
    'another agent reads finished work before the person does ("have it double-checked")',
  ),
  build_check: gate(
    'selfHealingBuildGate',
    'finished work is built, linted and tested, and the agent repairs what fails',
  ),
  hold_unchecked: gate(
    'holdUncheckedWork',
    'code that no build or test looked at waits for the person and is not merged by itself',
  ),
  unfinished_code: gate(
    'antiSlopGate',
    'looks for unfinished code such as TODOs and placeholders. The check for secrets is another one: only the person turns that off, on the page `checks`',
  ),
  completion_signal: gate(
    'requireCompletionSignal',
    'an agent must say that it is finished; one that only stops does not count as done',
  ),
  auto_start: {
    about:
      'ready tasks start by themselves ("work through my list", "don\'t start anything on your own" is off). Everywhere it only allows it; in a project it is the switch on its board',
    ...SWITCH,
    read: ({ db, tickets }, projectId) =>
      word(
        projectId === null ? getFactorySettings(db).autoPickupReady : tickets.autoStart(projectId).enabled,
      ),
    refuse: ({ db }, value, projectId) =>
      projectId !== null && value === 'on' && !getFactorySettings(db).autoPickupReady
        ? 'Starting ready tasks automatically is off for all projects. Turn it on there first.'
        : null,
    save: (c, value, projectId) =>
      projectId === null
        ? saveFactorySettings(c, { autoPickupReady: value === 'on' })
        : c.tickets.switchAutoStart(projectId, value === 'on'),
  },
  take_backlog: switched(
    'autoPickupBacklog',
    'when no task is ready, the most urgent one of the backlog is started',
  ),
  same_time: {
    about: 'how many tasks run at the same time in all projects together ("one after another" is 1)',
    ...number(1, MAX_CONCURRENCY),
    read: ({ scheduler }) => String(scheduler.state().maxConcurrentRuns),
    save: ({ scheduler }, value) => scheduler.update({ maxConcurrentRuns: Number(value) }),
  },
  per_project: limit('sameTime', 'how many tasks of one project run at the same time', number(1, 4)),
  starts_per_day: limit(
    'perDay',
    'how many tasks start by themselves per project and day ("use less", "spend less")',
    number(1, 1_000, true),
  ),
  agent_tasks: counted(
    'maxTicketDepth',
    'how many times a task added by an agent may lead to further ones',
    number(1, 10),
  ),
  combine_lines: switched(
    'autoResolveAdditiveConflicts',
    'two tasks that only added lines at the same place are combined by themselves',
  ),
  one_after_other: switched(
    'serializeOverlappingTickets',
    'tasks that change the same files run one after the other',
  ),
  outputs_gb: counted(
    'buildOutputsQuotaGb',
    'gigabytes per project for finished builds; older ones are deleted beyond it',
    number(0.5, 1_000, false, false),
  ),
  limit_new: atLimit('newRuns', 'new tasks when their agent is at its usage limit: wait, or another agent'),
  limit_running: atLimit('inFlight', 'running tasks when their agent reaches its usage limit'),
  limit_failed: atLimit('failed', 'tasks whose agent stops with an error or is not signed in'),
  commits_by: {
    about: 'whose name stands on commits',
    values: 'Name <email>',
    exact: true,
    parse: (said) => {
      const found = /^"?([^<>"]+?)"?\s*<([^<>\s]+)>$/.exec(said);
      const who = found && CommitIdentity.safeParse({ name: found[1], email: found[2] });
      return who?.success ? `${who.data.name} <${who.data.email}>` : undefined;
    },
    read: ({ db }) => {
      const { name, email } = getFactorySettings(db).commitIdentity;
      return `${name} <${email}>`;
    },
    save: (c, value) => {
      const [name, email] = value.slice(0, -1).split(' <') as [string, string];
      return saveFactorySettings(c, { commitIdentity: { name, email } });
    },
  },
  token_limit: {
    about: 'the most tokens one task may use before it pauses and asks the person',
    ...number(TOKEN_LIMIT_MIN, TOKEN_LIMIT_MAX, true),
    read: ({ db }, projectId) => String((projectId && readTokenLimit(db, projectId).tokens) || 'none'),
    save: ({ db }, value, projectId) =>
      writeTokenLimit(db, projectId!, { tokens: value === 'none' ? null : Number(value) }),
  },
  local_only: {
    about:
      'only models on the person\'s own servers see this project ("nothing may leave my network"). Only the person can turn it off, in the settings of the project',
    values: 'on',
    parse: SWITCH.parse,
    read: ({ db }, projectId) => word(projectId !== null && projectIsLocalOnly(db, projectId)),
    refuse: (_c, value) =>
      value === 'off'
        ? 'Only you can let a project use other models again. Do it in the settings of the project.'
        : null,
    save: ({ db }, _value, projectId) => writeProjectSettings(db, projectId!, { localOnly: true }),
  },
  keep_pushed: {
    about:
      'main is sent to its Git server after each merge ("keep GitHub up to date"). It is apart from `merge`: off does not stop merging',
    ...SWITCH,
    read: ({ db }, projectId) =>
      word(projectId !== null && readRepositorySettings(db, projectId).keepMainPushed),
    refuse: ({ db }, value, projectId) =>
      value === 'on' && !db.select().from(projects).where(eq(projects.id, projectId!)).get()?.repoUrl
        ? 'This project has no Git server yet. Connect a repository first.'
        : null,
    save: ({ repository }, value, projectId) =>
      repository.update(projectId!, { keepMainPushed: value === 'on' }),
  },
  mute_project: {
    about: 'no notifications about this project: nothing of it reaches a phone, ntfy or a webhook',
    ...SWITCH,
    read: ({ db }, projectId) => word(projectId !== null && notificationsMuted(db, projectId)),
    save: ({ db }, value, projectId) =>
      writeProjectSettings(db, projectId!, { notificationsMuted: value === 'on' }),
  },
  auto_pull: {
    about: 'new commits on the Git server are fetched into the project by themselves',
    ...SWITCH,
    read: ({ db }, projectId) => word(projectId !== null && readRepositorySettings(db, projectId).autoPull),
    save: ({ gitPage }, value, projectId) => gitPage.updateSettings(projectId!, { autoPull: value === 'on' }),
  },
  notify: {
    about: 'messages to ntfy or a webhook',
    ...SWITCH,
    read: ({ notifications }) => word(notifications.getSettings().enabled),
    refuse: ({ notifications }, value) =>
      value === 'on' && !notifications.getSettings().url
        ? 'Say first where messages go: an ntfy topic, or a webhook such as Discord.'
        : null,
    save: ({ notifications }, value) => notifications.updateSettings({ enabled: value === 'on' }),
  },
  tell_needs_you: event('onWaitingInput', 'tell the person when an agent needs them'),
  tell_ready: event('onRunFinished', 'tell the person when work is ready to review'),
  tell_limit: event('onRateLimited', 'tell the person when an agent reaches its usage limit'),
  tell_limit_over: event('onQuotaResumed', 'tell the person when a usage limit is over'),
  tell_git: event('onGitEvents', 'tell the person when a pull stops, or a release or deploy ends'),
  tell_new_version: event('onNewVersion', 'tell the person when a new version of Emberline is out'),
  quiet_hours: {
    about: 'no messages in these hours, for example at night',
    values: 'off, on, or HH:MM-HH:MM',
    parse: (said, { notifications }) => {
      if (OFF.has(said)) return 'off';
      if (ON.has(said)) return quietText({ ...notifications.getSettings().quietHours, enabled: true });
      const found = new RegExp(String.raw`^${CLOCK}\s*(?:-|–|to|until)\s*${CLOCK}$`).exec(said);
      const [from, to] = found ? [clock(found[1], found[2]), clock(found[3], found[4])] : [];
      return from && to && from !== to ? `${from}-${to}` : undefined;
    },
    read: ({ notifications }) => quietText(notifications.getSettings().quietHours),
    save: ({ notifications }, value, _projectId, timeZone) => {
      const { quietHours } = notifications.getSettings();
      const [from, to] = value.split('-') as [string, string];
      return notifications.updateSettings({
        quietHours:
          value === 'off'
            ? { ...quietHours, enabled: false }
            : { enabled: true, from, to, timeZone: timeZone ?? quietHours.timeZone },
      });
    },
  },
  backups: {
    about: "backups of Emberline's own data",
    values: 'off, day HH:MM, or week <weekday> HH:MM',
    parse: (said, { backups }) => {
      if (OFF.has(said)) return 'off';
      const { schedule } = backups.get();
      if (ON.has(said)) return `day ${schedule.time}`;
      const found = new RegExp(
        String.raw`^(day|daily|week|weekly)(?:\s+([a-z]+|[0-6]))??(?:\s+(?:at\s+)?${CLOCK})?$`,
      ).exec(said);
      if (!found) return undefined;
      const time = found[3] === undefined ? schedule.time : clock(found[3], found[4]);
      if (!time) return undefined;
      if (found[1]!.startsWith('da')) return found[2] === undefined ? `day ${time}` : undefined;
      const day =
        found[2] === undefined ? schedule.weekday : /\d/.test(found[2]) ? +found[2] : DAYS.indexOf(found[2]);
      return day < 0 ? undefined : `week ${day} ${time}`;
    },
    read: ({ backups }) => {
      const { every, weekday, time } = backups.get().schedule;
      return every === 'off' ? 'off' : every === 'day' ? `day ${time}` : `week ${weekday} ${time}`;
    },
    save: ({ backups }, value) => {
      const [every, ...rest] = value.split(' ');
      return backups.updateSchedule({
        every,
        ...(every === 'week' ? { weekday: Number(rest[0]) } : {}),
        ...(rest.length > 0 ? { time: rest.at(-1) } : {}),
      });
    },
  },
  backups_kept: {
    about: 'how many of these backups are kept',
    ...number(1, MAX_KEPT_BACKUPS),
    read: ({ backups }) => String(backups.get().schedule.keep),
    save: ({ backups }, value) => backups.updateSchedule({ keep: Number(value) }),
  },
  assistant_tokens: {
    about: 'the most tokens you, the assistant, may use in a day',
    ...number(10_000, 100_000_000, true),
    read: ({ db }) => String(readAssistantSettings(db).dailyTokenLimit ?? 'none'),
    save: ({ db }, value) =>
      updateAssistantSettings(db, { dailyTokenLimit: value === 'none' ? null : Number(value) }),
  },
  cost_limit: {
    about: 'the most US dollars the work on API keys may cost in a month, estimated; then it waits',
    ...number(COST_LIMIT_MIN, COST_LIMIT_MAX, true, false),
    read: ({ costs }) => String(costs.limit().limitUsd ?? 'none'),
    save: ({ costs }, value) =>
      costs.setLimit({ limitUsd: value === 'none' ? null : Math.round(Number(value) * 100) / 100 }),
  },
  update_check: {
    about: 'looks for new versions of Emberline and the agents by itself',
    ...SWITCH,
    read: ({ updates }) => word(updates.config().autoCheck),
    save: ({ updates }, value) => updates.updateConfig({ autoCheck: value === 'on' }),
  },
};

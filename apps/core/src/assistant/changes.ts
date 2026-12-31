/**
 * The settings changes the assistant proposes: what a model may name is read here into a card, and the
 * person's press is applied here, through the same services as the pages of Settings. A secret comes
 * with the press only: it is never in a proposal, a prompt or an error.
 */
import {
  activePersonas,
  ASSISTANT_CHANGES_MAX,
  ASSISTANT_GROUP_ENTRIES_MAX,
  ASSISTANT_OPTIONAL_FIELDS,
  ASSISTANT_SETTING_SCOPE,
  AssistantAddition,
  type AssistantChange,
  type AssistantChangeYes,
  AssistantSettingId,
  AssistantSettingsPage,
  CustomSdkInput,
  customSdkId,
  FORGE_DEFAULT_SERVER_URL,
  ForgeProvider,
  HIDDEN_SECRET,
  MAX_ROUTES,
  type McpServerEntry,
  resolvePersona,
  type Route,
  SdkId,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { z, ZodError } from 'zod';
import { projects } from '../db/schema.js';
import type { DeployService } from '../deploy/service.js';
import { plainReason } from '../disk.js';
import { badRequest, notFound, PROJECT_GONE } from '../errors.js';
import { saveFactorySettings } from '../factory/save-settings.js';
import { getFactorySettings, resolveRunRoutes } from '../factory/settings.js';
import type { ForgeAccountsService } from '../forge/accounts.js';
import { remoteUrlForDisplay } from '../forge/hosts.js';
import { maskSecrets } from '../secrets/patterns.js';
import { generateKey, getPublicKey } from '../ssh-keys/store.js';
import { createTestAccount } from '../test-accounts/store.js';
import { clipText } from '../text/control-chars.js';
import { clean, oneLine } from '../tickets/project-summary.js';
import { CUSTOM_SDK_PREFIX, customSdks } from '../toolchain/custom-sdks.js';
import { runnerToolsDir } from '../toolchain/package-manager.js';
import { besideIds } from '../toolchain/sdk-releases.js';
import { ALL_PROJECTS, type AssistantScope, leftOutText, type NameOf } from './scope.js';
import { type SettingContext, SETTINGS, type SettingServices } from './setting-list.js';
import { assistantAgents, firstRoute, updateAssistantSettings } from './settings.js';
import { routeName, type Workers } from './workers.js';

export interface ChangeServices extends SettingServices {
  accounts: ForgeAccountsService;
  deploy: DeployService;
}

type Of<K extends AssistantChange['kind']> = Extract<AssistantChange, { kind: K }>;

const text = z.string().trim().catch('');
/** One entry of `changes` as a model writes it: every field but the kind may be missing. */
export const DraftChange = z.object({
  kind: z.string(),
  id: text.default(''),
  value: z
    .union([z.string(), z.number(), z.boolean()])
    .transform((v) => String(v).trim())
    .catch('')
    .default(''),
  project: text.default(''),
  agent: text.default(''),
  model: text.default(''),
  name: text.default(''),
  url: text.default(''),
  user: text.default(''),
  port: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .catch('')
    .default(''),
  sha256: text.default(''),
  programs: text.default(''),
  variables: z.array(z.string()).catch([]).default([]),
});
export type DraftChange = z.infer<typeof DraftChange>;

export const CHANGE_KINDS = ['setting', 'agent', 'mcp', 'skill', ...AssistantAddition.options, 'page'];

/** What Emberline's own MCP servers need before they work. */
const TOOL_SECRETS: Record<string, string> = {
  github: 'GITHUB_PERSONAL_ACCESS_TOKEN',
  postgres: 'DATABASE_URL',
};
const VENDORS = {
  anthropic: 'anthropicApiKey',
  openai: 'openaiApiKey',
  gemini: 'geminiApiKey',
} as const;
type Vendor = keyof typeof VENDORS;
const VENDOR_WORDS: Record<string, Vendor> = { claude: 'anthropic', codex: 'openai', google: 'gemini' };

/** Values that decide where something goes or what runs: the card says when the person never wrote one. */
const TELLING = new Set(['url', 'runs', 'host', 'sha256']);
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const loose = (value: string): string =>
  value
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/(?:\.git)?\/*$/, '')
    .replace(/\s+/g, ' ');

/** A value of a model for a field of the card; nothing where a secret stood in it. */
function fieldValue(value: string): string {
  const line = oneLine(value, 2_000);
  return line.includes(HIDDEN_SECRET) || maskSecrets(line) !== line ? '' : line;
}

/** A command line as a person writes it: quotes hold words together. */
function words(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

function isRepositoryUrl(url: string): boolean {
  if (/^[\w.-]+@[\w.-]+:.+/.test(url)) return true;
  if (!URL.canParse(url)) return false;
  const { host, pathname } = new URL(url);
  const known = ['github.com', 'gitlab.com'].includes(host.toLowerCase());
  return /\.git\/?$/.test(pathname) || (known && pathname.split('/').filter(Boolean).length > 1);
}

/**
 * Whether a change can be made without anything from the person: no secret, no empty field. `unsaid`: also
 * with a value that they never wrote.
 */
export function needsNobody(change: AssistantChange, unsaid: boolean): boolean {
  if (change.kind !== 'add' && change.kind !== 'tool') return true;
  if (change.secrets.some((secret) => !secret.optional)) return false;
  if (change.kind === 'tool') return true;
  const spare = ASSISTANT_OPTIONAL_FIELDS[change.what] ?? [];
  return (
    (unsaid || change.unsaid.length === 0) &&
    Object.entries(change.fields).every(([name, value]) => spare.includes(name) || value.trim() !== '')
  );
}

/**
 * Whether an address that the person never wrote stands in what the model was given, such as the title of
 * an imported issue: then somebody else can have put it there.
 */
export function comesFromElsewhere(change: AssistantChange, prompt: string): boolean {
  if (change.kind !== 'add') return false;
  const given = loose(prompt);
  return change.unsaid.some((name) => {
    const value = loose(change.fields[name] ?? '');
    return value !== '' && given.includes(value);
  });
}

/** Settings whose smaller value deletes what is beyond it, for good. */
const KEEPS: ReadonlySet<string> = new Set(['backups_kept', 'outputs_gb']);
export const deletesOld = (change: AssistantChange): boolean =>
  change.kind === 'setting' && KEEPS.has(change.setting) && !(Number(change.to) >= Number(change.from));

export class Changes {
  private readonly c: SettingContext;

  constructor(
    private readonly services: ChangeServices,
    private readonly workers: Workers,
    private readonly installed: Parameters<typeof firstRoute>[1],
    mergeSwitched: SettingContext['mergeSwitched'],
  ) {
    this.c = {
      ...services,
      readyAgents: () => workers.ready(null).map((w) => w.agent),
      mergeSwitched,
    };
  }

  /** What the assistant is told of the settings. No address, key or value of a variable is among it. */
  async facts(scope: AssistantScope, projectId: string | null): Promise<string> {
    const { db } = this.services;
    const sdks = await this.services.toolchain.getSdkStatuses();
    const settings = getFactorySettings(db);
    const one = projectId !== null && scope.projects.some((p) => p.id === projectId) ? projectId : null;
    const lines = AssistantSettingId.options.map((id) => {
      const { about, values, read } = SETTINGS[id];
      const where = ASSISTANT_SETTING_SCOPE[id];
      // A name is enough here, and an email address stays out.
      const now = (of: string | null) =>
        id === 'commits_by' ? read(this.c, of).split(' <')[0] : read(this.c, of);
      const state =
        where === undefined
          ? `Now ${now(null)}.`
          : scope.group
            ? `For each project. Now ${byValue(scope, now)}.`
            : where === 'both'
              ? `For one project or all. Now ${now(null)}${one ? `, in this project ${now(one)}` : ''}.`
              : `For one project.${one ? ` Now ${now(one)}.` : ''}`;
      return `- \`${id}\` (${values}): ${about}. ${state}`;
    });
    const tools = (list: readonly { id: string; name: string; enabled: boolean }[]) =>
      list
        .map((x) => `\`${oneLine(x.id, 64)}\` (${oneLine(x.name, 60)}) ${x.enabled ? 'on' : 'off'}`)
        .join(', ') || 'none';
    const starts = activePersonas().flatMap((p) => {
      const [first] = settings.personaRoutes[p.id] ?? [];
      return first ? [`\`${p.id}\` ${routeName(first)}`] : [];
    });
    const answers = firstRoute(db, this.installed);
    return [
      `Settings you can change:\n${lines.join('\n')}`,
      `Who starts on the tasks of each persona: ${starts.join(', ')}. You, the \`assistant\`, answer with ${answers ? routeName(answers) : 'nobody'}.`,
      `MCP servers: ${tools(settings.mcpServers)}.`,
      `Skills: ${tools(settings.skillPlugins)}.`,
      `SDKs: ${sdks
        .map(({ id, custom, installed, installing }) => {
          const state = installing ? 'being installed' : installed ? 'installed' : 'not installed';
          return `${custom ? oneLine(custom.name, 40) : id} (${state})`;
        })
        .join(', ')}.`,
      `Git accounts: ${
        this.services.accounts
          .list()
          .accounts.map((a) => `${a.provider} at ${new URL(a.serverUrl).host}`)
          .join(', ') || 'none'
      }. Emberline's own SSH key: ${getPublicKey(db, 'shared') ? 'made already' : 'not made yet'}.`,
    ].join('\n\n');
  }

  /**
   * The changes a model asked for, as the card shows them, or why they are left out. `said`: the
   * person's own messages.
   */
  read(
    drafts: readonly DraftChange[],
    scope: AssistantScope,
    projectId: string | null,
    said: readonly string[],
  ): { changes: AssistantChange[]; pages: AssistantSettingsPage[]; leftOut?: string } | string {
    const pages = new Set<AssistantSettingsPage>();
    const changes: AssistantChange[] = [];
    const leftOut = new Map<string, string>();
    let same = 0;
    for (const draft of drafts.slice(0, ASSISTANT_CHANGES_MAX + 1).flatMap((x) => inGroup(x, scope))) {
      if (draft.kind === 'page') {
        const page = AssistantSettingsPage.safeParse(draft.id);
        if (!page.success) return 'It named a page of Settings that does not exist.';
        pages.add(page.data);
        continue;
      }
      const read = this.readOne(draft, scope, projectId, said);
      if (typeof read === 'string') {
        if (!draft.each) return read;
        // One wish for a whole group: a project where it cannot be keeps it from no other.
        leftOut.set(draft.each, read);
      } else if (read === null) same += 1;
      // The last word on the same setting counts.
      else {
        const before = changes.findIndex((c) => about(c) === about(read));
        if (before >= 0) changes.splice(before, 1);
        changes.push(read);
      }
    }
    if (
      drafts.length > ASSISTANT_CHANGES_MAX ||
      changes.length > (scope.group ? ASSISTANT_GROUP_ENTRIES_MAX : ASSISTANT_CHANGES_MAX)
    )
      return 'It proposed too many changes at once.';
    if (changes.length === 0 && pages.size === 0) {
      const [why] = leftOut.values();
      if (why) return why;
      if (same > 0) return 'It is set that way already.';
    }
    return {
      changes,
      pages: [...pages],
      ...(leftOut.size > 0 ? { leftOut: leftOutText(leftOut) } : {}),
    };
  }

  /** Null: it is that way already. */
  private readOne(
    draft: DraftChange,
    scope: AssistantScope,
    chat: string | null,
    said: readonly string[],
  ): AssistantChange | string | null {
    const { db } = this.services;
    const found = draft.project
      ? scope.projects.find(
          (p) => same(p.slug, draft.project) || same(p.name, draft.project) || p.id === draft.project,
        )
      : null;
    if (found === undefined) return 'It named a project that this chat is not about.';
    // In the chat about all projects, a model at times picks one the person did not speak of.
    const words = loose(said.join('\n'));
    const named =
      chat !== null ||
      scope.group ||
      [found?.name, found?.slug].some((x) => x && words.includes(x.toLowerCase()))
        ? found
        : null;
    const only = chat ?? (scope.projects.length === 1 ? scope.projects[0]!.id : null);
    const open = { state: 'open' as const, error: null };
    switch (draft.kind) {
      case 'setting': {
        const id = AssistantSettingId.safeParse(draft.id.toLowerCase());
        if (!id.success) return 'It named a setting that cannot be changed from this chat.';
        const setting = SETTINGS[id.data];
        const where = ASSISTANT_SETTING_SCOPE[id.data];
        const of = where === undefined ? null : (named?.id ?? (where === 'project' ? only : null));
        if (where === 'project' && of === null) return 'Say which project this is for.';
        const to = setting.parse(setting.exact ? draft.value : draft.value.toLowerCase(), this.c);
        if (to === undefined) return 'It named a value that this setting does not have.';
        const refused = setting.refuse?.(this.c, to, of);
        if (refused) return refused;
        const from = setting.read(this.c, of);
        const differing = of === null ? (setting.differing?.(this.c, to) ?? []) : [];
        if (from === to && differing.length === 0) return null;
        return { ...open, kind: 'setting', setting: id.data, projectId: of, from, to };
      }
      case 'agent': {
        const persona = same(draft.id, 'assistant')
          ? 'assistant'
          : activePersonas().find((p) => same(p.id, draft.id) || same(p.label, draft.id))?.id;
        if (!persona) return 'It named a persona that does not exist.';
        const found = this.workers.find(null, draft.agent, draft.model);
        if (typeof found === 'string') return found;
        // Without a model a persona gets the one that suits it.
        const [suited] = persona === 'assistant' ? [] : resolveRunRoutes(db, resolvePersona(persona), found);
        const route = suited ? { agent: suited.agent, model: suited.model } : found;
        if (persona === 'assistant' && !assistantAgents(db, this.installed).includes(route.agent))
          return 'This agent cannot answer for the assistant.';
        const now = this.routeOf(persona);
        if (now && now.agent === route.agent && now.model === route.model) return null;
        return {
          ...open,
          kind: 'agent',
          persona,
          route,
          from: now ? routeName(now) : '',
          to: routeName(route),
        };
      }
      case 'mcp':
      case 'skill': {
        const settings = getFactorySettings(db);
        const list: readonly { id: string; name: string; enabled: boolean }[] =
          draft.kind === 'mcp' ? settings.mcpServers : settings.skillPlugins;
        const tool = list.find((x) => same(x.id, draft.id) || same(x.name, draft.id));
        if (!tool)
          return draft.kind === 'mcp'
            ? 'It named an MCP server that does not exist.'
            : 'It named a skill that does not exist.';
        const on = SETTINGS.merge.parse((draft.value || 'on').toLowerCase(), this.c) === 'on';
        if (tool.enabled === on) return null;
        const server = settings.mcpServers.find((x) => draft.kind === 'mcp' && x.id === tool.id);
        const secret = on && server ? TOOL_SECRETS[server.id] : undefined;
        return {
          ...open,
          kind: 'tool',
          type: draft.kind,
          id: tool.id,
          name: tool.name,
          on,
          runs: server ? maskSecrets(server.url ?? [server.command, ...server.args].join(' ')) : null,
          secrets: secret && !server!.env[secret] ? [{ name: secret, optional: false }] : [],
        };
      }
      default: {
        const what = AssistantAddition.safeParse(draft.kind);
        if (!what.success) return 'It proposed a step that Emberline does not know.';
        // The address of one repository is not that of a server.
        if (what.data === 'git_account' && (named ?? only) && isRepositoryUrl(draft.url))
          return this.readAddition('repository', draft, named?.id ?? null, only, said);
        return this.readAddition(what.data, draft, named?.id ?? null, only, said);
      }
    }
  }

  private readAddition(
    what: AssistantAddition,
    draft: DraftChange,
    named: string | null,
    only: string | null,
    said: readonly string[],
  ): Of<'add'> | string | null {
    const { db } = this.services;
    const made = (
      given: Partial<Pick<Of<'add'>, 'projectId' | 'choice' | 'secrets' | 'exists'>>,
      fields: Record<string, string>,
      known: readonly string[] = [],
    ): Of<'add'> => {
      const words = said.map((s) => loose(s)).join('\n');
      const filled = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fieldValue(v)]));
      return {
        kind: 'add',
        state: 'open',
        error: null,
        what,
        projectId: null,
        choice: null,
        secrets: [],
        exists: false,
        publicKey: null,
        ...given,
        fields: filled,
        unsaid: Object.entries(filled).flatMap(([name, value]) =>
          TELLING.has(name) && value && !known.includes(value) && !words.includes(loose(value)) ? [name] : [],
        ),
      };
    };
    const secret = (name: string, optional = false) => ({ name, optional });
    const project = named ?? only;
    switch (what) {
      case 'git_account': {
        const picked = ForgeProvider.options.find((p) => same(p, draft.id));
        const provider =
          picked ?? ForgeProvider.options.find((p) => draft.url.toLowerCase().includes(`${p}.`)) ?? 'gitea';
        const own = FORGE_DEFAULT_SERVER_URL[provider];
        const url = draft.url || own;
        const hostOf = (address: string) =>
          URL.canParse(address) ? new URL(address).host.toLowerCase() : null;
        const host = hostOf(url);
        const taken = this.services.accounts.list().accounts.some((a) => hostOf(a.serverUrl) === host);
        if (host && taken)
          return `There is an account for ${host} already. Change its token in Settings, under Git accounts.`;
        // Of github.com only the server counts, whatever repository the person named.
        const server = own && host === hostOf(own) ? own : url;
        return made({ choice: provider, secrets: [secret('token')] }, { url: server }, [own]);
      }
      case 'repository': {
        const row =
          project === null ? null : db.select().from(projects).where(eq(projects.id, project)).get();
        if (!row) return 'Say which project this is for.';
        const now = row.repoUrl ? remoteUrlForDisplay(row.repoUrl).display : null;
        if (now && loose(now) === loose(draft.url)) return null;
        return made({ projectId: row.id, choice: now }, { url: draft.url });
      }
      case 'ssh_key':
        return made(
          {
            projectId: named,
            exists: getPublicKey(db, named === null ? 'shared' : { projectId: named }) !== null,
          },
          {},
        );
      case 'mcp_server':
        return made(
          {
            secrets: [...new Set(draft.variables.map((v) => v.split('=')[0]!.trim()))]
              // An address takes headers instead, whose names may hold hyphens.
              .filter((name) => VARIABLE.test(draft.url ? name.replaceAll('-', '_') : name))
              .slice(0, 10)
              .map((name) => secret(name, true)),
          },
          { name: draft.name || draft.id, runs: draft.url || draft.value },
        );
      case 'sdk': {
        const own = customSdks(db).find((s) => same(s.name, draft.id));
        const id = own
          ? `${CUSTOM_SDK_PREFIX}${customSdkId(own.name)}`
          : [...SdkId.options, ...besideIds(db, runnerToolsDir())].find((x) => same(x, draft.id));
        return id
          ? { ...made({ choice: id }, {}), fields: own ? { name: own.name } : {} }
          : 'Emberline does not have this SDK.';
      }
      case 'custom_sdk':
        return made(
          {},
          {
            name: draft.name || draft.id,
            url: draft.url,
            sha256: draft.sha256,
            programs: draft.programs || 'bin',
            variables: draft.variables.join(' '),
          },
        );
      case 'channel': {
        const webhook = !same(draft.id, 'ntfy');
        return webhook
          ? made({ choice: 'webhook', secrets: [secret('url')] }, {})
          : made({ choice: 'ntfy', secrets: [secret('token', true)] }, { url: draft.url });
      }
      case 'api_key': {
        const word = draft.id.toLowerCase();
        const vendor = VENDOR_WORDS[word] ?? word;
        return vendor in VENDORS
          ? made({ choice: vendor, secrets: [secret('key')] }, {})
          : 'Emberline has no place for a key of this company.';
      }
      case 'server':
        return made(
          {},
          { name: draft.name || draft.url, host: draft.url, user: draft.user, port: draft.port || '22' },
        );
      case 'test_account':
        return project === null
          ? 'Say which project this is for.'
          : made(
              { projectId: project, secrets: [secret('password')] },
              { name: draft.name || draft.user, username: draft.user },
            );
    }
  }

  private routeOf(persona: string): { agent: Route['agent']; model: Route['model'] } | null {
    const { db } = this.services;
    return persona === 'assistant'
      ? firstRoute(db, this.installed)
      : (getFactorySettings(db).personaRoutes[persona]?.[0] ?? null);
  }

  /**
   * An open change for a project that was deleted since is left out, and says so. `chosen`: where the
   * person wants it instead.
   */
  withoutGone(change: AssistantChange, chosen?: string | null): AssistantChange {
    if (change.state !== 'open' || (change.kind !== 'setting' && change.kind !== 'add')) return change;
    const elsewhere = change.kind === 'setting' && ASSISTANT_SETTING_SCOPE[change.setting] === 'both';
    const projectId = elsewhere && chosen !== undefined ? chosen : change.projectId;
    return projectId === null || this.exists(projectId)
      ? change
      : { ...change, state: 'left_out', error: PROJECT_GONE };
  }

  /** An open card tells what is so now, not when it was proposed. */
  fresh(proposed: AssistantChange): AssistantChange {
    const change = this.withoutGone(proposed);
    if (change.state !== 'open') return change;
    if (change.kind === 'setting') {
      const setting = SETTINGS[change.setting];
      const { db } = this.services;
      const read = (id: string | null) => setting.read(this.c, id);
      return {
        ...change,
        from: read(change.projectId),
        differing: setting.differing?.(this.c, change.to) ?? [],
        ...(ASSISTANT_SETTING_SCOPE[change.setting] === 'both'
          ? {
              now: Object.fromEntries([
                ['', read(null)],
                ...db
                  .select({ id: projects.id })
                  .from(projects)
                  .all()
                  .map(({ id }) => [id, read(id)]),
              ]),
            }
          : {}),
      };
    }
    if (change.kind === 'agent') {
      const now = this.routeOf(change.persona);
      return { ...change, from: now ? routeName(now) : '' };
    }
    return change;
  }

  private exists(projectId: string): boolean {
    return (
      this.services.db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get() !==
      undefined
    );
  }

  /** Applies one change as the person confirmed it, and returns it as it stands then. */
  async apply(
    change: AssistantChange,
    yes: AssistantChangeYes,
    timeZone: string | null,
  ): Promise<AssistantChange> {
    const secrets = yes.secrets ?? {};
    try {
      return { ...(await this.save(change, yes, timeZone)), state: 'done', error: null };
    } catch (error) {
      let message =
        error instanceof ZodError ? (error.issues[0]?.message ?? error.message) : plainReason(error);
      for (const value of Object.values(secrets))
        if (value.trim()) message = message.split(value.trim()).join(HIDDEN_SECRET);
      return { ...withFields(change, yes), state: 'open', error: message };
    }
  }

  /** The setting itself, where a card about tasks changes one along with them. */
  setMerge(projectId: string | null, on: boolean): void {
    void SETTINGS.merge.save(this.c, on ? 'on' : 'off', projectId, null);
  }

  private async save(
    change: AssistantChange,
    yes: AssistantChangeYes,
    timeZone: string | null,
  ): Promise<AssistantChange> {
    for (const { name, optional } of change.kind === 'tool' || change.kind === 'add' ? change.secrets : [])
      if (!optional && !yes.secrets?.[name]?.trim()) throw badRequest('Fill in every field first.');
    switch (change.kind) {
      case 'setting': {
        const setting = SETTINGS[change.setting];
        const projectId =
          ASSISTANT_SETTING_SCOPE[change.setting] === 'both' && yes.projectId !== undefined
            ? yes.projectId
            : change.projectId;
        if (projectId !== null && !this.exists(projectId)) throw notFound(PROJECT_GONE);
        const refused = setting.refuse?.(this.c, change.to, projectId);
        if (refused) throw badRequest(refused);
        const { now: _, differing: __, ...rest } = change;
        const from = setting.read(this.c, projectId);
        await setting.save(this.c, change.to, projectId, timeZone);
        return { ...rest, projectId, from };
      }
      case 'agent':
        this.saveRoute(change);
        return change;
      case 'tool':
        this.saveTool(change, yes.secrets ?? {});
        return change;
      case 'add': {
        const filled = withFields(change, yes) as Of<'add'>;
        const spare = ASSISTANT_OPTIONAL_FIELDS[change.what] ?? [];
        for (const [name, value] of Object.entries(change.fields))
          if (!(yes.fields?.[name] ?? value).trim() && !spare.includes(name))
            throw badRequest('Fill in every field first.');
        if (change.projectId !== null && !this.exists(change.projectId)) throw notFound(PROJECT_GONE);
        const values = { ...change.fields, ...pick(yes.fields, Object.keys(change.fields)) };
        const publicKey = await this.add(change, values, yes);
        // What the person typed may hold a key of its own: the message keeps none.
        return { ...filled, publicKey: publicKey ?? null };
      }
    }
  }

  private saveRoute({ persona, route }: Of<'agent'>): void {
    const { db } = this.services;
    const again = this.workers.find(null, route.agent, route.model);
    if (typeof again === 'string') throw badRequest(again);
    if (persona === 'assistant') {
      updateAssistantSettings(db, { route });
      return;
    }
    if (!activePersonas().some((p) => p.id === persona))
      throw badRequest('This persona does not exist any more.');
    const [first] = resolveRunRoutes(db, resolvePersona(persona), route);
    const chain = getFactorySettings(db).personaRoutes[persona] ?? [];
    const next = [
      chain.find((r) => r.agent === route.agent && r.model === route.model) ?? first!,
      ...chain.slice(1).filter((r) => r.agent !== route.agent || r.model !== route.model),
    ].slice(0, MAX_ROUTES);
    saveFactorySettings(this.c, { personaRoutes: { [persona]: next } });
  }

  private saveTool({ type, id, on, secrets }: Of<'tool'>, given: Record<string, string>): void {
    const { mcpServers, skillPlugins } = getFactorySettings(this.services.db);
    if (!(type === 'mcp' ? mcpServers : skillPlugins).some((x) => x.id === id))
      throw badRequest('It does not exist any more.');
    if (type === 'skill') {
      saveFactorySettings(this.c, {
        skillPlugins: skillPlugins.map((x) => (x.id === id ? { ...x, enabled: on } : x)),
      });
      return;
    }
    const env = typed(secrets, given);
    saveFactorySettings(this.c, {
      mcpServers: mcpServers.map((x) => (x.id === id ? { ...x, enabled: on, env: { ...x.env, ...env } } : x)),
    });
  }

  /** Returns the public key the person copies next, where there is one. */
  private async add(
    { what, choice, projectId, secrets }: Of<'add'>,
    fields: Record<string, string>,
    { secrets: given = {}, allowHttp }: AssistantChangeYes,
  ): Promise<string | undefined> {
    const { db, accounts, repository, deploy, toolchain, notifications } = this.services;
    const field = (name: string) => (fields[name] ?? '').trim();
    const secret = (name: string) => (given[name] ?? '').trim();
    switch (what) {
      case 'git_account':
        await accounts.create({
          provider: choice,
          serverUrl: field('url'),
          token: secret('token'),
          allowHttp: allowHttp === true,
        });
        return;
      case 'repository':
        // The card showed the address that this one replaces.
        await repository.connect(projectId!, { url: field('url'), replace: choice !== null });
        return;
      case 'ssh_key': {
        if (projectId === null) return (getPublicKey(db, 'shared') ?? generateKey(db, 'shared')).publicKey;
        const { slug } = db.select().from(projects).where(eq(projects.id, projectId)).get()!;
        const key = getPublicKey(db, { projectId }) ?? generateKey(db, { projectId, slug });
        db.update(projects).set({ sshKeyChoice: 'own' }).where(eq(projects.id, projectId)).run();
        return key.publicKey;
      }
      case 'mcp_server': {
        const [name, runs] = [field('name'), field('runs')];
        const remote = /^https?:\/\//i.test(runs);
        if (remote && !URL.canParse(runs)) throw badRequest('This address is not complete.');
        const [command = '', ...args] = remote ? [] : words(runs);
        const id = name
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 64);
        const { mcpServers } = getFactorySettings(db);
        if (!id) throw badRequest('Write a name with letters or digits.');
        if (mcpServers.some((x) => x.id === id))
          throw badRequest(`There is an MCP server named ${name} already.`);
        const entry: McpServerEntry = {
          id,
          name,
          description: '',
          icon: '🔌',
          transport: remote ? (/\/sse\/?$/.test(runs) ? 'sse' : 'http') : 'stdio',
          command,
          args,
          url: remote ? runs : null,
          env: remote ? {} : typed(secrets, given),
          headers: remote ? typed(secrets, given) : {},
          enabled: true,
          builtIn: false,
          personas: [],
          projects: [],
        };
        saveFactorySettings(this.c, { mcpServers: [...mcpServers, entry] });
        return;
      }
      case 'sdk':
        await this.install(choice!);
        return;
      case 'custom_sdk': {
        const sdk = CustomSdkInput.parse({
          name: field('name'),
          url: field('url'),
          sha256: field('sha256'),
          programs: field('programs'),
          variables: words(field('variables')).map((pair) => {
            const [name = '', ...value] = pair.split('=');
            return { name, value: value.join('=') };
          }),
        });
        // A press whose install could not start added it already.
        if (!customSdks(db).some((x) => x.name === sdk.name && x.url === sdk.url && x.sha256 === sdk.sha256))
          toolchain.addCustomSdk(sdk);
        await this.install(`${CUSTOM_SDK_PREFIX}${customSdkId(sdk.name)}`);
        return;
      }
      case 'channel':
        notifications.updateSettings({
          enabled: true,
          provider: choice === 'ntfy' ? 'ntfy' : 'webhook',
          url: choice === 'ntfy' ? field('url') : secret('url'),
          // The one of the address before belongs to that server.
          token: (choice === 'ntfy' && secret('token')) || null,
        });
        return;
      case 'api_key':
        saveFactorySettings(this.c, { [VENDORS[choice as Vendor]]: secret('key') });
        return;
      case 'server': {
        const { publicKey } = deploy.addServer({
          name: field('name'),
          host: field('host'),
          user: field('user'),
          port: Number(field('port')),
        });
        return publicKey;
      }
      case 'test_account':
        createTestAccount(db, projectId!, {
          name: field('name'),
          username: field('username'),
          password: given.password ?? '',
        });
        return;
    }
  }

  private async install(id: string): Promise<void> {
    const { toolchain } = this.services;
    const sdk = (await toolchain.getSdkStatuses()).find((s) => s.id === id);
    if (!sdk) throw badRequest('Emberline does not have this SDK.');
    if (!sdk.installed && !sdk.installing) await toolchain.executeSdkAction(id, { action: 'install' });
  }
}

const pick = (from: Record<string, string> = {}, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(names.flatMap((name) => (from[name] === undefined ? [] : [[name, from[name]]])));

/** The variables of an MCP server the person filled in. */
const typed = (secrets: readonly { name: string }[], given: Record<string, string>): Record<string, string> =>
  Object.fromEntries(
    secrets.flatMap(({ name }) => (given[name]?.trim() ? [[name, given[name].trim()]] : [])),
  );

/** The change with the person's corrections, without any key among them. */
function withFields(change: AssistantChange, yes: AssistantChangeYes): AssistantChange {
  if (change.kind !== 'add') return change;
  const edited = pick(yes.fields, Object.keys(change.fields));
  return {
    ...change,
    fields: Object.fromEntries(
      Object.entries({ ...change.fields, ...edited }).map(([name, value]) => [
        name,
        maskSecrets(clipText(clean(value), 2_000)),
      ]),
    ),
    // A field the person wrote over is theirs.
    unsaid: change.unsaid.filter((name) => (edited[name] ?? change.fields[name]) === change.fields[name]),
  };
}

/** A change of a setting of each project that names none stands for every project of the chat's group. */
function inGroup(draft: DraftChange, scope: AssistantScope): (DraftChange & { each?: string })[] {
  if (!scope.group) return [draft];
  const all =
    draft.project === '' || same(draft.project, ALL_PROJECTS) || same(draft.project, scope.group.name);
  const setting = AssistantSettingId.safeParse(draft.id.toLowerCase());
  const perProject =
    draft.kind === 'setting' && setting.success && ASSISTANT_SETTING_SCOPE[setting.data] !== undefined;
  if (!all) return [draft];
  return perProject
    ? scope.projects.map((p) => ({ ...draft, project: p.id, each: p.name }))
    : [{ ...draft, project: '' }];
}

/** "on in `a`, `b`; off in `c`", or only the value when it is the same everywhere. */
function byValue(scope: AssistantScope, read: (projectId: string) => string | undefined): string {
  const values = new Map<string, string[]>();
  for (const { id, slug } of scope.projects) {
    const value = read(id) ?? '';
    values.set(value, [...(values.get(value) ?? []), `\`${slug}\``]);
  }
  return values.size === 1
    ? `${[...values.keys()][0]} in all of them`
    : [...values].map(([value, slugs]) => `${value} in ${slugs.join(', ')}`).join('; ');
}

/** What a change is about: two of the same on one card make no sense. */
function about(change: AssistantChange): string {
  if (change.kind === 'setting') return `setting ${change.setting} ${change.projectId}`;
  if (change.kind === 'agent') return `agent ${change.persona}`;
  if (change.kind === 'tool') return `${change.type} ${change.id}`;
  return `${change.what} ${change.projectId} ${change.choice} ${JSON.stringify(change.fields)}`;
}

/** A change in the words that a later answer is told. */
export function changeText(change: AssistantChange, nameOf: NameOf = () => undefined): string {
  // Of the name on commits, the email address stays out, as in `facts`.
  const value = (text: string) =>
    change.kind === 'setting' && change.setting === 'commits_by' ? text.split(' <')[0] : text;
  const what =
    change.kind === 'setting'
      ? `\`${change.setting}\`${change.projectId === null ? '' : ` of ${nameOf(change.projectId) ?? 'one project'}`} from ${value(change.from)} to ${value(change.to)}`
      : change.kind === 'agent'
        ? `\`${change.persona}\` from ${change.from} to ${change.to}`
        : change.kind === 'tool'
          ? [change.name, change.on ? 'on' : 'off'].join(' ')
          : [`add ${change.what}`, change.choice, change.fields.name].filter(Boolean).join(' ');
  return `${what} (${{ open: 'not done', done: 'done', left_out: 'left out by the person' }[change.state]})`;
}

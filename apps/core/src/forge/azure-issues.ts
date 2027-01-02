/**
 * The work items of an Azure DevOps project, read and written back like the issues of the other servers.
 * They belong to the project and not to one of its repositories, every process names its own states, and
 * their texts are HTML.
 */
import type { ForgeIssue, IssueComment } from '@emberline/protocol';
import { HttpError, notFound } from '../errors.js';
import { azureFetch, azureRefusal, repositoryApi } from './azure.js';
import {
  type FetchLike,
  type ForgeTarget,
  type IssueListQuery,
  type IssueListResult,
  ISSUES_PAGE_SIZE,
  ISSUES_PAGE_SIZE_MAX,
  RateLimitError,
  readJson,
} from './issues.js';

type Json = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const record = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(Boolean).map(record) : []);

/** States that end the work in the processes Azure DevOps comes with, for servers that do not tell. */
const ENDED = ['closed', 'done', 'completed', 'removed'];
const ENDED_CATEGORIES = ['Completed', 'Removed'];
/** How long the states of a project are taken as they were read. */
const STATES_FOR_MS = 60 * 60_000;
/** The newest changes of a work item that are looked through for comments. */
const UPDATES_READ = 200;
/** More of a text than this is not read. */
const HTML_MAX = 200_000;

interface ProjectStates {
  /** By type, then state, both in lower case: whether it ends the work. Empty when the server does not tell. */
  types: Map<string, Map<string, boolean>>;
  /** The state a type's work is closed with. */
  done: Map<string, string>;
  until: number;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', amp: '&' };

/** The plain text of a work item's HTML: its lines, list marks and links stay. */
export function plainText(html: string): string {
  return html
    .slice(0, HTML_MAX)
    .replace(/\r/g, '')
    .replace(/<a\b[^<>]*\bhref="([^"<>]*)"[^<>]*>([^<>]*)<\/a>/gi, (_, href: string, name: string) =>
      name.trim() === href || !name.trim() ? href : `${name} (${href})`,
    )
    .replace(/<li\b[^<>]*>/gi, '\n- ')
    .replace(/<br\b[^<>]*>|<\/(?:p|div|li|ul|ol|tr|h[1-6]|pre)>/gi, '\n')
    .replace(/<\/?[a-z!][^<>]*>/gi, '')
    .replace(
      /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,4}));/gi,
      (all, dec?: string, hex?: string, name?: string) => {
        if (name) return ENTITIES[name.toLowerCase()] ?? all;
        const code = dec ? Number(dec) : parseInt(hex!, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
      },
    )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const quoted = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/** A person as these servers give one: an object, or on old ones `Name <account>`. */
function person(value: unknown): string | null {
  if (typeof value === 'string') return /<([^<>]+)>$/.exec(value)?.[1] ?? (value || null);
  const { uniqueName, displayName, name } = record(value);
  return text(uniqueName) || text(displayName) || text(name) || null;
}

const tagsOf = (fields: Json): string[] =>
  text(fields['System.Tags'])
    .split(';')
    .map((tag) => tag.trim())
    .filter(Boolean);

/** Whether a work item's address is in the project the repository at `repoWebUrl` belongs to. */
export function inAzureProject(url: string, repoWebUrl: string): boolean {
  const [, base = '', name = ''] = /^(.*)\/_git\/([^/]+)$/i.exec(repoWebUrl) ?? [];
  const at = url.toLowerCase();
  return [base, `${base}/${name}`].some(
    (project) => base !== '' && at.startsWith(`${project.toLowerCase()}/_workitems/`),
  );
}

export class AzureIssues {
  private readonly projects = new Map<string, string>();
  private readonly states = new Map<string, ProjectStates>();

  constructor(
    private readonly fetch: FetchLike,
    private readonly now: () => number,
  ) {}

  async list(target: ForgeTarget, query: IssueListQuery): Promise<IssueListResult> {
    const project = await this.project(target);
    const states = await this.statesOf(target, project);
    const page = query.page ?? 1;
    const perPage = Math.min(
      Math.max(1, Math.trunc(query.perPage ?? ISSUES_PAGE_SIZE)),
      ISSUES_PAGE_SIZE_MAX,
    );
    const labels = (query.labels ?? '')
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean);
    const where = [
      '[System.TeamProject] = @project',
      "[System.WorkItemType] NOT IN GROUP 'Microsoft.HiddenCategory'",
      "[System.WorkItemType] NOT IN GROUP 'Microsoft.TestCaseCategory'",
      ...labels.map((label) => `[System.Tags] CONTAINS ${quoted(label)}`),
      ...(query.search?.trim() ? [`[System.Title] CONTAINS ${quoted(query.search.trim())}`] : []),
      ...this.stateFilter(states, query.state ?? 'open'),
    ];
    const wiql = `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.ChangedDate] DESC`;
    // One more than the page holds tells whether there is another.
    const found = await this.ask(target, `${project}/_apis/wit/wiql?$top=${page * perPage + 1}`, {
      method: 'POST',
      body: { query: wiql },
    });
    const ids = list(found.workItems).map((item) => Number(item.id));
    const wanted = ids.slice((page - 1) * perPage, page * perPage);
    const read =
      wanted.length === 0
        ? []
        : list(
            (
              await this.ask(
                target,
                `${project}/_apis/wit/workitems?ids=${wanted.join(',')}&errorPolicy=omit`,
              )
            ).value,
          );
    const byId = new Map(read.map((raw) => [Number(raw.id), raw]));
    const has = (issue: ForgeIssue) =>
      labels.every((label) => issue.labels.some((own) => own.toLowerCase() === label.toLowerCase())) &&
      ((query.state ?? 'open') === 'all' || issue.state === (query.state ?? 'open'));
    return {
      items: wanted
        .filter((id) => byId.has(id))
        .map((id) => byId.get(id)!)
        .map((raw) => this.issue(raw, project, states))
        .filter(has),
      nextPage: ids.length > page * perPage ? page + 1 : null,
      notModified: false,
      etag: null,
      rateLimit: { remaining: null, resetAt: null, low: false },
    };
  }

  async get(target: ForgeTarget, number: number): Promise<ForgeIssue> {
    const project = await this.project(target);
    return this.issue(
      await this.item(target, project, number),
      project,
      await this.statesOf(target, project),
    );
  }

  /** What people wrote in the discussion, the oldest first. */
  async comments(target: ForgeTarget, number: number): Promise<IssueComment[]> {
    const project = await this.project(target);
    const { rev } = await this.item(target, project, number);
    const skip = Math.max(0, Number(rev) - UPDATES_READ) || 0;
    const { value } = await this.ask(
      target,
      `${project}/_apis/wit/workitems/${number}/updates?$top=${UPDATES_READ}&$skip=${skip}`,
    );
    return list(value).flatMap((update) => {
      const said = plainText(text(record(record(update.fields)['System.History']).newValue));
      // The newest change is dated in the year 9999: its own field has the time.
      const at =
        text(record(record(update.fields)['System.ChangedDate']).newValue) || text(update.revisedDate);
      return said ? [{ author: person(update.revisedBy), text: said, at }] : [];
    });
  }

  async comment(target: ForgeTarget, number: number, said: string): Promise<void> {
    await this.change(target, number, { 'System.History': escapeHtml(said).replace(/\n/g, '<br>') });
  }

  async close(target: ForgeTarget, number: number): Promise<void> {
    const project = await this.project(target);
    const fields = record((await this.item(target, project, number)).fields);
    const { done } = await this.statesOf(target, project);
    const state = done.get(text(fields['System.WorkItemType']).toLowerCase()) ?? 'Closed';
    await this.change(target, number, { 'System.State': state });
  }

  private async change(target: ForgeTarget, number: number, fields: Record<string, string>): Promise<void> {
    const project = await this.project(target);
    await this.ask(target, `${project}/_apis/wit/workitems/${number}`, {
      method: 'PATCH',
      contentType: 'application/json-patch+json',
      body: Object.entries(fields).map(([name, value]) => ({ op: 'add', path: `/fields/${name}`, value })),
    });
  }

  private async project(target: ForgeTarget): Promise<string> {
    const at = target.remote.repoWebUrl;
    const known = this.projects.get(at);
    if (known) return known;
    const { project } = await repositoryApi(this.fetch, target);
    this.projects.set(at, project);
    return project;
  }

  private async item(target: ForgeTarget, project: string, number: number): Promise<Json> {
    const raw = await this.ask(target, `${project}/_apis/wit/workitems/${number}`, {}, true);
    // A number is unique in the whole collection, and the server also answers for other projects.
    const of = text(record(raw.fields)['System.TeamProject']).toLowerCase();
    if (of !== decodeURIComponent(project.split('/').at(-1)!).toLowerCase())
      throw notFound(`#${number} is a work item of another project`);
    return raw;
  }

  private async statesOf(target: ForgeTarget, project: string): Promise<ProjectStates> {
    const known = this.states.get(project);
    if (known && this.now() < known.until) return known;
    const { value } = await this.ask(target, `${project}/_apis/wit/workitemtypes`);
    const read: ProjectStates = { types: new Map(), done: new Map(), until: this.now() + STATES_FOR_MS };
    for (const type of list(value)) {
      const name = text(type.name).toLowerCase();
      const states = list(type.states).filter((state) => text(state.category));
      if (states.length === 0) continue;
      const ends = (state: Json) => ENDED_CATEGORIES.includes(text(state.category));
      read.types.set(name, new Map(states.map((state) => [text(state.name).toLowerCase(), ends(state)])));
      const done = states.find((state) => state.category === 'Completed');
      if (done) read.done.set(name, text(done.name));
    }
    this.states.set(project, read);
    return read;
  }

  /** Narrows the query down; a state that ends one type's work and not another's is told apart afterwards. */
  private stateFilter({ types }: ProjectStates, state: 'open' | 'closed' | 'all'): string[] {
    if (state === 'all') return [];
    const all = [...types.values()].flatMap((states) => [...states]);
    const ended = new Set(all.filter(([, ends]) => ends).map(([name]) => name));
    if (ended.size === 0) for (const name of ENDED) ended.add(name);
    if (state === 'open') for (const [name, ends] of all) if (!ends) ended.delete(name);
    if (ended.size === 0) return [];
    return [`[System.State] ${state === 'open' ? 'NOT IN' : 'IN'} (${[...ended].map(quoted).join(', ')})`];
  }

  private issue(raw: Json, project: string, { types }: ProjectStates): ForgeIssue {
    const fields = record(raw.fields);
    const formats = record(raw.multilineFieldsFormat);
    const long = (name: string) => {
      const value = text(fields[name]);
      return formats[name] === 'markdown' ? value.trim() : plainText(value);
    };
    const criteria = long('Microsoft.VSTS.Common.AcceptanceCriteria');
    const steps = long('Microsoft.VSTS.TCM.ReproSteps');
    const state = text(fields['System.State']).toLowerCase();
    const ends =
      types.get(text(fields['System.WorkItemType']).toLowerCase())?.get(state) ?? ENDED.includes(state);
    const comments = fields['System.CommentCount'];
    return {
      externalId: String(raw.id),
      number: Number(raw.id),
      title: text(fields['System.Title']),
      body: [
        long('System.Description'),
        steps && `Steps to reproduce:\n${steps}`,
        criteria && `Acceptance criteria:\n${criteria}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      labels: tagsOf(fields),
      url: `${project}/_workitems/edit/${Number(raw.id)}`,
      author: person(fields['System.CreatedBy']),
      updatedAt: text(fields['System.ChangedDate']),
      state: ends ? 'closed' : 'open',
      ...(typeof comments === 'number' ? { commentCount: comments } : {}),
    };
  }

  private async ask(
    target: ForgeTarget,
    url: string,
    init: Parameters<typeof azureFetch>[3] = {},
    missing = false,
  ): Promise<Json> {
    const res = await azureFetch(this.fetch, url, target.token, init);
    if (res.ok) return record(await readJson(res));
    if (res.status === 429) {
      const seconds = Number(res.headers.get('retry-after')) || 60;
      throw new RateLimitError(this.now() + seconds * 1000, 'Azure DevOps asks to wait');
    }
    if (missing && res.status === 404) throw notFound('work item not found on the forge');
    if (res.status === 401 || res.status === 403)
      throw new HttpError(
        502,
        'forge_error',
        `Azure DevOps refused the request (${res.status}): the token needs to read and write work items`,
      );
    throw await azureRefusal(res, target);
  }
}

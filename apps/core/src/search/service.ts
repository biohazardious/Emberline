import {
  isEmberlineRequest,
  successorExtra,
  SEARCH_MIN_LENGTH,
  type SearchHit,
  withoutProjectSummary,
} from '@emberline/protocol';
import { and, desc, eq, inArray, like, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { indexQuery, SAID_TYPES, saidText } from './index-tables.js';
import { projects, runEvents, runs, tickets } from '../db/schema.js';

/** Hits per kind: enough to choose from, few enough to read. */
const PER_KIND = 8;
/** A long session says a word often; past this many matches the older ones add no new run. */
const SAID_SCAN = 400;
/** Runs whose stored prompt has the words, before what Emberline added to it is left out. */
const RUN_SCAN = 400;
const EXCERPT = 120;
const MAX_WORDS = 8;

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);

/** `%` and `_` in what a person typed are letters, not wildcards. */
const pattern = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`;

/** The words around the first match, on one line. */
export function excerptOf(text: string, words: readonly string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  const found = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const start = Math.max(0, Math.min(...(found.length ? found : [0])) - 30);
  const cut = flat.slice(start, start + EXCERPT);
  return `${start > 0 ? '…' : ''}${cut}${start + EXCERPT < flat.length ? '…' : ''}`;
}

/** Every word has to be in the text; upper and lower case are the same for a to z. */
export function search(db: Db, query: string): SearchHit[] {
  const words = wordsOf(query);
  if (words.join('').length < SEARCH_MIN_LENGTH) return [];
  const all = (text: SQL) => and(...words.map((w) => like(text, sql`${pattern(w)} escape '\\'`)));
  const indexed = indexQuery(words);
  const work = (kind: 'task' | 'run', id: SQLWrapper) =>
    indexed === null
      ? undefined
      : sql`${id} in (select ref from search_entries where kind = ${kind}
          and id in (select rowid from search_work where search_work match ${indexed}))`;
  const inTitle = (title: string) => words.every((w) => title.toLowerCase().includes(w));

  const taskText = sql`${tickets.key} || ' ' || ${tickets.title} || ' ' || ${tickets.body}`;
  const taskHits = db
    .select()
    .from(tickets)
    .where(and(work('task', tickets.id), all(taskText)))
    // A match in the title first, then the task touched last.
    .orderBy(desc(all(sql`${tickets.key} || ' ' || ${tickets.title}`)!), desc(tickets.updatedAt))
    .limit(PER_KIND)
    .all()
    .map((t): SearchHit => {
      const title = `${t.key} ${t.title}`;
      return {
        kind: 'task',
        id: t.id,
        projectId: t.projectId,
        title,
        excerpt: inTitle(title) ? null : excerptOf(t.body, words),
      };
    });

  // A task is one result, however many runs it had and however often its words were said.
  const listed = new Set(taskHits.map((t) => t.id));
  const isNew = (r: { id: string; ticketId: string | null }) => {
    const about = r.ticketId ?? r.id;
    if (listed.has(about)) return false;
    listed.add(about);
    return true;
  };
  const has = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((w) => lower.includes(w));
  };

  const runTitle = (r: { title: string | null; prompt: string; projectName: string }) =>
    r.title ?? (excerptOf(withoutProjectSummary(r.prompt), []) || r.projectName);
  const runColumns = {
    id: runs.id,
    projectId: runs.projectId,
    ticketId: runs.ticketId,
    title: runs.title,
    prompt: runs.prompt,
    branch: runs.branch,
    projectName: projects.name,
  };
  const runHits: SearchHit[] = [];
  const matchingRuns = db
    .select(runColumns)
    .from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(
      and(
        work('run', runs.id),
        all(sql`coalesce(${runs.title}, '') || ' ' || coalesce(${runs.branch}, '') || ' ' || ${runs.prompt}`),
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(RUN_SCAN)
    .all();
  for (const r of matchingRuns) {
    if (runHits.length >= PER_KIND) break;
    const text = `${r.branch ?? ''} ${withoutProjectSummary(r.prompt)}`;
    if (!has(`${r.title ?? ''} ${text}`) || !isNew(r)) continue;
    const title = runTitle(r);
    runHits.push({
      kind: 'run',
      id: r.id,
      projectId: r.projectId,
      ticketId: r.ticketId,
      title,
      excerpt: inTitle(title) ? null : excerptOf(text, words),
    });
  }

  const said = sql<string>`${sql.raw(saidText('run_events.type', 'run_events.payload'))}`;
  const answers: SearchHit[] = [];
  const matches = db
    .select({ ...runColumns, type: runEvents.type, said })
    .from(runEvents)
    .innerJoin(runs, eq(runs.id, runEvents.runId))
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(
      and(
        indexed === null
          ? undefined
          : sql`${runEvents.id} in (select rowid from search_said where search_said match ${indexed})`,
        inArray(runEvents.type, [...SAID_TYPES]),
        all(said),
      ),
    )
    .orderBy(desc(runEvents.id))
    .limit(SAID_SCAN)
    .all();
  for (const m of matches) {
    if (answers.length >= PER_KIND) break;
    const text = m.type === 'Stop' ? m.said : successorExtra(withoutProjectSummary(m.said).trim());
    if (m.type !== 'Stop' && (!text || isEmberlineRequest(text))) continue;
    if (!has(text) || !isNew(m)) continue;
    answers.push({
      kind: 'answer',
      id: m.id,
      projectId: m.projectId,
      ticketId: m.ticketId,
      title: runTitle(m),
      excerpt: excerptOf(text, words),
    });
  }
  return [...taskHits, ...runHits, ...answers];
}

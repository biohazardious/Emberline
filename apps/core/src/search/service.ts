import { SEARCH_MIN_LENGTH, type SearchHit } from '@emberline/protocol';
import { and, desc, eq, inArray, like, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runEvents, runs, tickets } from '../db/schema.js';

/** Hits per kind: enough to choose from, few enough to read. */
const PER_KIND = 8;
/** A long session says a word often; past this many matches the older ones add no new run. */
const SAID_SCAN = 200;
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
  const inTitle = (title: string) => words.every((w) => title.toLowerCase().includes(w));

  const taskText = sql`${tickets.key} || ' ' || ${tickets.title} || ' ' || ${tickets.body}`;
  const taskHits = db
    .select()
    .from(tickets)
    .where(all(taskText))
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

  const runTitle = (r: { title: string | null; prompt: string; projectName: string }) =>
    r.title ?? (excerptOf(r.prompt, []) || r.projectName);
  const runColumns = {
    id: runs.id,
    projectId: runs.projectId,
    title: runs.title,
    prompt: runs.prompt,
    branch: runs.branch,
    projectName: projects.name,
  };
  const runHits = db
    .select(runColumns)
    .from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(
      all(sql`coalesce(${runs.title}, '') || ' ' || coalesce(${runs.branch}, '') || ' ' || ${runs.prompt}`),
    )
    .orderBy(desc(runs.createdAt))
    .limit(PER_KIND)
    .all()
    .map((r): SearchHit => {
      const title = runTitle(r);
      const excerpt = inTitle(title) ? null : excerptOf(`${r.branch ?? ''} ${r.prompt}`, words);
      return { kind: 'run', id: r.id, projectId: r.projectId, title, excerpt };
    });

  // What the agent said at the end of a turn, and what it was told.
  const said = sql<string>`case ${runEvents.type}
    when 'Stop' then json_extract(${runEvents.payload}, '$.last_assistant_message')
    when 'prompt_sent' then json_extract(${runEvents.payload}, '$.text')
    else json_extract(${runEvents.payload}, '$.prompt') end`;
  const answers = new Map<string, SearchHit>();
  const matches = db
    .select({ ...runColumns, said })
    .from(runEvents)
    .innerJoin(runs, eq(runs.id, runEvents.runId))
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(and(inArray(runEvents.type, ['Stop', 'UserPromptSubmit', 'prompt_sent']), all(said)))
    .orderBy(desc(runEvents.id))
    .limit(SAID_SCAN)
    .all();
  const listed = new Set(runHits.map((r) => r.id));
  for (const m of matches) {
    if (answers.size >= PER_KIND) break;
    if (answers.has(m.id) || listed.has(m.id)) continue;
    answers.set(m.id, {
      kind: 'answer',
      id: m.id,
      projectId: m.projectId,
      title: runTitle(m),
      excerpt: excerptOf(m.said, words),
    });
  }
  return [...taskHits, ...runHits, ...answers.values()];
}

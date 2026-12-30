/**
 * The full-text index of the search: where three letters of a word stand, for tasks, runs and what was
 * said. Triggers keep it, so no writer has to think of it. It only narrows the rows down; the search
 * itself still looks at their text (service.ts).
 */
import type Database from 'better-sqlite3';

/** What the agent said at the end of a turn, and what it was told. */
export const SAID_TYPES = ['Stop', 'UserPromptSubmit', 'prompt_sent'] as const;
/** The words of an event of {@link SAID_TYPES}. */
export const saidText = (type: string, payload: string) =>
  `case ${type} when 'Stop' then json_extract(${payload}, '$.last_assistant_message')
    when 'prompt_sent' then json_extract(${payload}, '$.text')
    else json_extract(${payload}, '$.prompt') end`;

const types = SAID_TYPES.map((type) => `'${type}'`).join(', ');
const taskText = (row: string) => `${row}key || ' ' || ${row}title || ' ' || ${row}body`;
const runText = (row: string) =>
  `coalesce(${row}title, '') || ' ' || coalesce(${row}branch, '') || ' ' || ${row}prompt`;

const FTS = (name: string) =>
  `create virtual table ${name} using fts5(text, content = '', contentless_delete = 1, tokenize = 'trigram')`;
const entry = (kind: string, row: string) =>
  `(select id from search_entries where kind = '${kind}' and ref = ${row}.id)`;

/** A task or run has a text id, and the index knows its rows by number. */
const work = (table: string, kind: string, text: (row: string) => string, columns: string) => ({
  [`search_${kind}_added`]: `after insert on ${table} begin
      insert into search_entries (kind, ref) values ('${kind}', new.id);
      insert into search_work (rowid, text) values (${entry(kind, 'new')}, ${text('new.')});
    end`,
  [`search_${kind}_changed`]: `after update of ${columns} on ${table} begin
      insert or replace into search_work (rowid, text) values (${entry(kind, 'new')}, ${text('new.')});
    end`,
  [`search_${kind}_removed`]: `after delete on ${table} begin
      delete from search_work where rowid = ${entry(kind, 'old')};
      delete from search_entries where kind = '${kind}' and ref = old.id;
    end`,
});

const TRIGGERS: Record<string, string> = {
  ...work('tickets', 'task', taskText, 'key, title, body'),
  ...work('runs', 'run', runText, 'title, branch, prompt'),
  search_said_added: `after insert on run_events when new.type in (${types}) begin
      insert into search_said (rowid, text) values (new.id, ${saidText('new.type', 'new.payload')});
    end`,
  search_said_changed: `after update of payload on run_events when new.type in (${types}) begin
      insert or replace into search_said (rowid, text) values (new.id, ${saidText('new.type', 'new.payload')});
    end`,
  search_said_removed: `after delete on run_events when old.type in (${types}) begin
      delete from search_said where rowid = old.id;
    end`,
};

/**
 * Makes the index and fills it, once. Not a migration: one that builds `runs` or `tickets` anew takes
 * their triggers with it, and then the index is made again here.
 */
export function ensureSearchIndex(sqlite: Database.Database): void {
  const there = new Set(
    sqlite
      .prepare(`select name from sqlite_master where substr(name, 1, 7) = 'search_'`)
      .all()
      .map((row) => (row as { name: string }).name),
  );
  const tables = ['search_entries', 'search_work', 'search_said'];
  if ([...tables, ...Object.keys(TRIGGERS)].every((name) => there.has(name))) return;
  sqlite.transaction(() => {
    for (const name of Object.keys(TRIGGERS)) sqlite.exec(`drop trigger if exists ${name}`);
    for (const name of tables) sqlite.exec(`drop table if exists ${name}`);
    sqlite.exec(`
      create table search_entries (id integer primary key, kind text not null, ref text not null, unique (kind, ref));
      ${FTS('search_work')};
      ${FTS('search_said')};
      insert into search_entries (kind, ref) select 'task', id from tickets union all select 'run', id from runs;
      insert into search_work (rowid, text)
        select e.id, ${taskText('t.')} from tickets t join search_entries e on e.kind = 'task' and e.ref = t.id;
      insert into search_work (rowid, text)
        select e.id, ${runText('r.')} from runs r join search_entries e on e.kind = 'run' and e.ref = r.id;
      insert into search_said (rowid, text)
        select id, ${saidText('type', 'payload')} from run_events where type in (${types});
    `);
    for (const [name, body] of Object.entries(TRIGGERS)) sqlite.exec(`create trigger ${name} ${body}`);
  })();
}

/** The index's question for all of these words; null when it knows none of them, being too short. */
export function indexQuery(words: readonly string[]): string | null {
  const known = words.filter((word) => [...word].length >= 3);
  return known.length === 0 ? null : known.map((word) => `"${word.replaceAll('"', '""')}"`).join(' AND ');
}

import { PROJECT_SUMMARY_HEADING, type SearchHit, type SearchResponse } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projects, runEvents, runs, tickets } from './db/schema.js';
import { ensureSearchIndex } from './search/index-tables.js';
import { excerptOf } from './search/service.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let headers: Record<string, string>;

beforeEach(async () => {
  t = await createTestApp();
  headers = authHeaders(await setupAndLogin(t.app));
  const at = new Date('2026-12-01T10:00:00Z');
  t.db
    .insert(projects)
    .values({
      id: 'p1',
      name: 'Shop',
      slug: 'shop',
      path: '/w/shop',
      createdAt: at,
    } as typeof projects.$inferInsert)
    .run();
  const ticket = (n: number, title: string, body = '') =>
    t.db
      .insert(tickets)
      .values({
        id: `t${n}`,
        projectId: 'p1',
        number: n,
        key: `SHOP-${n}`,
        title,
        body,
        status: 'todo',
        position: n,
        createdAt: at,
        updatedAt: new Date(at.getTime() + n),
      })
      .run();
  const run = (id: string, title: string | null, prompt: string, ticketId: string | null = null) =>
    t.db
      .insert(runs)
      .values({
        id,
        projectId: 'p1',
        agent: 'claude',
        title,
        ticketId,
        prompt,
        state: 'done',
        createdAt: at,
        stateChangedAt: at,
        worktreePath: '/w/x',
        hookTokenHash: 'h',
      })
      .run();
  const event = (runId: string, type: string, payload: unknown) =>
    t.db.insert(runEvents).values({ runId, ts: at, source: 'hook', type, payload }).run();
  ticket(1, 'Add a sitemap', 'List every public page.');
  ticket(2, 'Search box', 'Results link to pages from the sitemap when there are some.');
  ticket(3, 'Give 100% refunds');
  run('r1', 'SHOP-1 Add a sitemap', 'Write sitemap.xml');
  run('r2', null, 'Look at the checkout and tell me what is slow');
  event('r2', 'Stop', {
    last_assistant_message: 'The tax lookup runs once per line item.\nCaching it helps.',
  });
  event('r2', 'UserPromptSubmit', { prompt: 'Use Redis for that' });
  run(
    'r3',
    'SHOP-3 Give 100% refunds',
    `Refund the card.\n\n${PROJECT_SUMMARY_HEADING}\nA shop with a wishlist.`,
    't3',
  );
  run('r4', 'SHOP-3 Give 100% refunds', 'Refund the voucher too.', 't3');
  event('r4', 'Stop', { last_assistant_message: 'The voucher keeps its number.' });
  event('r2', 'PreToolUse', { tool_name: 'Bash', tool_input_summary: 'grep zanzibar' });
});
afterEach(() => t.close());

const find = async (q: string): Promise<SearchHit[]> => {
  const res = await t.app.inject({ url: `/api/search?q=${encodeURIComponent(q)}`, headers });
  expect(res.statusCode).toBe(200);
  return (res.json() as SearchResponse).hits;
};
const brief = (hits: SearchHit[]) => hits.map((h) => `${h.kind} ${h.id}`);

describe('GET /api/search', () => {
  it('needs a sign-in', async () => {
    expect((await t.app.inject({ url: '/api/search?q=sitemap' })).statusCode).toBe(401);
  });

  it('finds tasks by key, title and text, a title match first', async () => {
    expect(brief(await find('sitemap'))).toEqual(['task t1', 'task t2', 'run r1']);
    expect((await find('sitemap'))[0]).toMatchObject({ title: 'SHOP-1 Add a sitemap', excerpt: null });
    expect((await find('sitemap'))[1]!.excerpt).toContain('from the sitemap');
    expect(brief(await find('shop-2'))).toEqual(['task t2']);
  });

  it('finds a run by what the agent answered and by what it was told', async () => {
    const [hit, ...rest] = await find('TAX lookup');
    expect(rest).toEqual([]);
    expect(hit).toMatchObject({
      kind: 'answer',
      id: 'r2',
      title: 'Look at the checkout and tell me what is slow',
    });
    expect(hit!.excerpt).toBe('The tax lookup runs once per line item. Caching it helps.');
    expect(brief(await find('redis'))).toEqual(['answer r2']);
  });

  it('lists a task once, and not for what Emberline added to its prompt', async () => {
    expect(brief(await find('wishlist'))).toEqual([]);
    expect(brief(await find('refund'))).toEqual(['task t3']);
    expect(brief(await find('voucher'))).toEqual(['run r4']);
  });

  it('wants every word, and leaves out what an agent only did', async () => {
    expect(await find('tax zebra')).toEqual([]);
    expect(await find('zanzibar')).toEqual([]);
  });

  it('takes % and _ as they were typed, and answers nothing to nothing', async () => {
    expect(brief(await find('100%'))).toEqual(['task t3']);
    expect(await find('_%')).toEqual([]);
    expect(await find('a')).toEqual([]);
    expect(await find('')).toEqual([]);
    expect(await find("' or 1=1 --")).toEqual([]);
  });
});

describe('the index behind it', () => {
  const sql = (text: string) => t.db.$client.prepare(text);

  it('follows every change, and forgets what is deleted', async () => {
    t.db.update(tickets).set({ title: 'Add a wardrobe' }).where(eq(tickets.id, 't1')).run();
    expect(brief(await find('wardrobe'))).toEqual(['task t1']);
    t.db.update(runs).set({ title: 'The armchair' }).where(eq(runs.id, 'r2')).run();
    expect(brief(await find('armchair'))).toEqual(['run r2']);
    t.db.delete(projects).run();
    for (const table of ['search_entries', 'search_work', 'search_said'])
      expect(sql(`select count(*) as n from ${table}`).get()).toEqual({ n: 0 });
  });

  it('is made again when a migration took its triggers with a table', async () => {
    sql('drop trigger search_task_changed').run();
    t.db.update(tickets).set({ title: 'Add a wardrobe' }).where(eq(tickets.id, 't1')).run();
    expect(brief(await find('wardrobe'))).toEqual([]);
    ensureSearchIndex(t.db.$client);
    expect(brief(await find('wardrobe'))).toEqual(['task t1']);
    expect(brief(await find('redis'))).toEqual(['answer r2']);
  });

  it('takes quotes as letters, and searches words too short for it', async () => {
    t.db.update(tickets).set({ body: 'Say "hi there" to go' }).where(eq(tickets.id, 't1')).run();
    expect(brief(await find('"hi go'))).toEqual(['task t1']);
    expect(brief(await find('go to'))).toEqual(['task t1']);
  });
});

describe('excerptOf', () => {
  it('shows the words around the match on one line', () => {
    const text = `${'before '.repeat(20)}needle\n${'after '.repeat(40)}`;
    const excerpt = excerptOf(text, ['needle']);
    expect(excerpt).toMatch(/^….*needle after.*…$/);
    expect(excerpt.length).toBeLessThanOrEqual(122);
  });
});

import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { NotificationSettings } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Db, getSetting, setSetting, openDb } from './db/index.js';
import { CronService } from './cron/service.js';
import { notificationLog, projects, runEvents, scheduledJobs } from './db/schema.js';
import { writeProjectSettings } from './db/project-settings.js';
import { updateFactorySettings } from './factory/settings.js';
import { PresenceRegistry } from './notifications/presence.js';
import { isQuiet } from './notifications/quiet-hours.js';
import { NotificationService, type NotificationServiceOptions } from './notifications/service.js';
import { computeStatus, NO_STATUS_FACTS, type StatusFacts } from './runs/status.js';

describe('NotificationService.dispatch', () => {
  it('delivers ntfy notifications whose title contains non-Latin-1 characters', async () => {
    const received: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        received.push(req.headers);
        res.writeHead(200).end('ok');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as { port: number };

    try {
      const service = new NotificationService(openDb(':memory:').db);
      const cfg: NotificationSettings = {
        enabled: true,
        provider: 'ntfy',
        url: `http://127.0.0.1:${port}/emberline`,
        token: null,
        onRateLimited: true,
        onQuotaResumed: true,
        onWaitingInput: true,
        onRunFinished: true,
        onGitEvents: true,
        onNewVersion: true,
        baseUrl: '',
        quietHours: { enabled: false, from: '22:00', to: '08:00', timeZone: 'UTC' },
      };
      const title = 'Claude quota limit reached — dispatch paused 🔥';
      const result = await service.dispatch(cfg, { event: 'rate_limited', title, body: 'body' });

      expect(result).toEqual({ ok: true, status: 200, error: null });
      const header = String(received[0]?.title ?? '');
      const match = /^=\?UTF-8\?B\?(.+)\?=$/.exec(header);
      expect(match).not.toBeNull();
      expect(Buffer.from(match?.[1] ?? '', 'base64').toString('utf8')).toBe(title);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

const CFG: NotificationSettings = {
  enabled: true,
  provider: 'webhook',
  url: 'http://127.0.0.1:9/unused',
  token: null,
  onRateLimited: false,
  onQuotaResumed: false,
  onWaitingInput: true,
  onRunFinished: true,
  onGitEvents: true,
  onNewVersion: true,
  baseUrl: '',
  quietHours: { enabled: false, from: '22:00', to: '08:00', timeZone: 'UTC' },
};

type Attention = { reason: string; detail: string | null; since: string; occurrence: string };

/** A service on a real in-memory DB, fed by a fake run source whose attention the test states per run. */
async function harness(
  cfg: Partial<NotificationSettings> = {},
  options: NotificationServiceOptions = {},
  db: Db = openDb(':memory:').db,
) {
  const { EventEmitter } = await import('node:events');
  let facts: StatusFacts = NO_STATUS_FACTS;
  const runs = Object.assign(new EventEmitter(), {
    attentionOf: (run: { attention?: Attention | null }) => {
      const full = { attention: null, ...run };
      return { ...full, status: computeStatus(full as never, facts) };
    },
  });
  const current = new Map<string, unknown>();
  runs.on('run', (r: { id: string }) => current.set(r.id, r));
  Object.assign(runs, {
    getRun: (id: string) => {
      const r = current.get(id);
      if (!r) throw new Error('no run');
      return runs.attentionOf(r as never);
    },
  });
  const logged: string[] = [];
  const service = new NotificationService(db, runs as never, undefined, {
    now: () => Date.parse('2026-10-18T09:00:00Z'),
    log: (message) => logged.push(message),
    ...options,
  });
  let settings: NotificationSettings = { ...CFG, ...cfg };
  service.getSettings = () => settings;
  const sent: { event: string; title: string; body: string; priority?: string }[] = [];
  let result = { ok: true, status: 200 as number | null, error: null as string | null };
  service.dispatch = async (_cfg, msg) => {
    sent.push({ event: msg.event, title: msg.title, body: msg.body, priority: msg.priority });
    return result;
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return {
    db,
    runs,
    logged,
    current,
    service,
    sent,
    flush,
    set: (patch: Partial<NotificationSettings>) => {
      settings = { ...settings, ...patch };
    },
    /** What core knows beyond the run (its checks, whether it was seen). */
    facts: (patch: Partial<StatusFacts>) => {
      facts = { ...facts, ...patch };
    },
    failSends: (ok: boolean) => {
      result = ok ? { ok: true, status: 200, error: null } : { ok: false, status: 500, error: 'HTTP 500' };
    },
  };
}

const att = (reason: string, id: number, detail: string | null = null, runId = 'r1'): Attention => ({
  reason,
  detail,
  since: '2026-10-18T10:00:00.000Z',
  occurrence: `${runId}:${reason}:${id}`,
});
const run = (state: string, lastEvent: string, attention: Attention | null, extra: object = {}) => ({
  id: 'r1',
  projectId: 'p1',
  title: 'T',
  branch: null,
  state,
  lastEvent,
  cancelled: false,
  stateChangedAt: '2026-10-18T10:00:00.000Z',
  attention,
  ...extra,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('NotificationService run events', () => {
  it('does not page on session startup or on runs the user cancelled (B14)', async () => {
    const h = await harness();
    // Core computes no attention for these: SessionStart-only waiting, a cancelled failure.
    h.runs.emit('run', run('waiting_input', 'SessionStart', null), true);
    h.runs.emit('run', run('failed', 'cancelled', null, { cancelled: true }), true);
    await h.flush();
    expect(h.sent).toEqual([]);
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true);
    h.runs.emit('run', run('failed', 'process_exited', att('failed', 9)), true);
    await h.flush();
    expect(h.sent.map((m) => m.event)).toEqual(['waiting_input', 'run_finished']);
  });

  it('writes in the language chosen in Settings and leaves the words of the agent alone', async () => {
    const h = await harness();
    updateFactorySettings(h.db, { language: 'tr' });
    h.runs.emit('run', run('waiting_input', 'Notification', att('held', 5, 'Which store?')), true);
    h.runs.emit('run', run('waiting_input', 'Notification', att('stalled', 6)), true);
    await h.flush();
    expect(h.sent.map(({ title, body }) => ({ title, body }))).toEqual([
      {
        title: 'Sizi bekliyor: T',
        body: '"T" çalıştırması sizin için bekletiliyor: Which store?. Siz yanıtlayana kadar görev İnceleme\'de kalır.',
      },
      {
        title: 'Sizi bekliyor: T',
        body: expect.stringContaining('uzun süredir ilerleme göstermedi') as string,
      },
    ]);
  });

  it('tells once more of a question that was let rest, and not while it rests', async () => {
    const h = await harness();
    const asked = run('waiting_input', 'Notification', att('question', 5, 'Which one?'));
    h.runs.emit('run', asked, true);
    await h.flush();
    expect(h.sent).toHaveLength(1);
    const at = '2026-10-18T10:15:00.000Z';
    h.facts({ reminder: { at, occurrence: 'r1:question:5', setAt: at, told: false } });
    h.runs.emit('run', { ...asked }, false);
    await h.flush();
    expect(h.sent).toHaveLength(1);
    h.facts({ reminder: null });
    for (let i = 0; i < 2; i++) h.runs.emit('reminder', h.runs.attentionOf(asked as never), at);
    await h.flush();
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]!.body).toContain('Which one?');
  });

  it('does not announce a handed-off run as completed', async () => {
    const h = await harness();
    h.runs.emit('run', run('done', 'Stop', null, { handedOffTo: 'x' }), true);
    await h.flush();
    expect(h.sent).toEqual([]);
  });

  it('pages once per occurrence, however often the same attention is emitted', async () => {
    const h = await harness();
    const waiting = run('waiting_input', 'Notification', att('permission', 5, 'Allow Bash?'));
    h.runs.emit('run', waiting, true);
    h.runs.emit('run', { ...waiting }, false);
    h.runs.emit('run', { ...waiting }, true);
    await h.flush();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.body).toContain('Allow Bash?');
    // A new occurrence (the agent asks again) pages again.
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 8, 'Which store?')), false);
    await h.flush();
    expect(h.sent).toHaveLength(2);
  });

  it('never repeats a logged occurrence after a restart', async () => {
    const first = await harness();
    first.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true);
    await first.flush();
    expect(first.sent).toHaveLength(1);
    const second = await harness({}, {}, first.db);
    second.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), false);
    second.runs.emit('run', run('waiting_input', 'Notification', att('question', 6)), false);
    await second.flush();
    expect(second.sent).toHaveLength(1);
  });

  it('logs as suppressed, without sending, an occurrence older than the service start (upgrade/restart)', async () => {
    const h = await harness({}, { now: () => Date.parse('2026-10-18T11:00:00Z') });
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), false);
    await h.flush();
    expect(h.sent).toEqual([]);
    expect(h.db.select().from(notificationLog).get()?.outcome).toBe('suppressed');
  });

  it('a throwing attention computation neither breaks the emit for other listeners nor escapes', async () => {
    const h = await harness();
    (h.runs as unknown as { attentionOf: () => never }).attentionOf = () => {
      throw new Error('db is locked');
    };
    const other = vi.fn();
    h.runs.on('run', other);
    expect(() =>
      h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true),
    ).not.toThrow();
    expect(other).toHaveBeenCalled();
    expect(h.logged.join()).toMatch(/notification/i);
  });

  it('follows the statuses: one switch pages every run that needs you, failures included', async () => {
    const reasons = ['question', 'permission', 'stalled', 'held', 'blocked', 'failed'];
    const h = await harness({ onWaitingInput: false, onRunFinished: true });
    const emitAll = () => {
      for (const [n, reason] of reasons.entries())
        h.runs.emit(
          'run',
          run(reason === 'failed' ? 'failed' : 'waiting_input', 'x', att(reason, n + 1)),
          true,
        );
    };
    emitAll();
    await h.flush();
    expect(h.sent).toEqual([]);
    h.set({ onWaitingInput: true });
    emitAll();
    await h.flush();
    expect(h.sent.map((m) => m.title)).toEqual(reasons.map(() => 'Needs you: T'));
    expect(h.sent.at(-1)!.event).toBe('run_finished');
    h.set({ enabled: false });
    h.runs.emit('run', run('waiting_input', 'x', att('question', 99)), true);
    await h.flush();
    expect(h.sent).toHaveLength(6);
  });

  it('sends nothing about a project a person silenced, and all about the others', async () => {
    const h = await harness({ onRunFinished: true });
    h.db
      .insert(projects)
      .values({ id: 'quiet', name: 'q', slug: 'q', path: '/q', key: 'Q', createdAt: new Date() } as never)
      .run();
    writeProjectSettings(h.db, 'quiet', { notificationsMuted: true });
    const ask = (id: string, projectId: string) =>
      h.runs.emit('run', { ...run('waiting_input', 'x', att('question', 1, null, id)), id, projectId }, true);
    ask('r1', 'quiet');
    await h.flush();
    expect(h.sent).toEqual([]);
    ask('r2', 'p1');
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  it('tells of ideas that are ready in Plan, once', async () => {
    const h = await harness({ onRunFinished: true });
    const later = new Date('2026-10-18T10:00:01.000Z');
    h.facts({ resolvedAt: later, resolution: 'planned' });
    const run = {
      id: 'r1',
      title: 'Ideas',
      projectId: 'p1',
      state: 'done',
      stateChangedAt: '2026-10-18T10:00:00.000Z',
    };
    h.runs.emit('run', run);
    h.runs.emit('run', run);
    await h.flush();
    expect(h.sent).toEqual([expect.objectContaining({ event: 'run_finished', title: 'Done: Ideas' })]);
  });

  it('pages "ready to review" when the checks end, not when the turn does, and not when seen', async () => {
    const h = await harness({ onRunFinished: true });
    h.facts({ checking: true });
    h.runs.emit('run', run('done', 'Stop', null), true);
    await h.flush();
    expect(h.sent).toEqual([]);
    h.facts({ checking: false });
    h.runs.emit('run', run('done', 'Stop', null), false);
    await h.flush();
    expect(h.sent.map((m) => m.title)).toEqual(['Ready to review: T']);

    const watched = await harness({ onRunFinished: true });
    watched.facts({ seenAt: new Date('2026-10-18T10:00:01Z') });
    watched.runs.emit('run', run('done', 'Stop', null), true);
    await watched.flush();
    expect(watched.sent).toEqual([]);
  });

  it('pages a held or blocked ticket with the blockers as text, not on the nudge', async () => {
    const h = await harness();
    h.facts({ checking: true });
    h.runs.emit('run', run('done', 'completion_nudged', null), false);
    h.runs.emit(
      'run',
      run('done', 'completion_blocked', att('blocked', 7, 'No signing key\nWhich store account?')),
      false,
    );
    h.runs.emit('run', run('done', 'completion_missing', att('held', 9, 'No completion signal')), false);
    await h.flush();
    expect(h.sent).toEqual([
      {
        event: 'waiting_input',
        title: 'Needs you: T',
        body: 'Run "T" cannot finish its ticket and needs you:\n- No signing key\n- Which store account?',
        priority: 'high',
      },
      expect.objectContaining({
        event: 'waiting_input',
        body: expect.stringContaining('No completion signal'),
      }),
    ]);
  });

  it("quotes only the start of a waiting agent's long question", async () => {
    const h = await harness();
    h.runs.emit('run', run('waiting_input', 'Stop', att('question', 3, 'Which one? '.repeat(200))), true);
    await h.flush();
    const body = h.sent[0]!.body;
    expect(body).toHaveLength(300);
    expect(body.endsWith('…')).toBe(true);
    expect(body).toMatch(/^Run "T" \(Stop\) is waiting for your input or permission\.\nWhich one\? /);
  });

  it('keeps the opt-in finished page, once per finish, and none for a failed or cancelled run', async () => {
    const h = await harness({ onRunFinished: true });
    h.runs.emit('run', run('done', 'Stop', null), true);
    h.runs.emit('run', run('done', 'Stop', null), true);
    await h.flush();
    expect(h.sent.map((m) => m.title)).toEqual(['Ready to review: T']);
    const log = h.db.select().from(notificationLog).all();
    expect(log).toHaveLength(1);
    expect(log[0]!.occurrence).toMatch(/^r1:finished:/);
    const off = await harness({ onRunFinished: false });
    off.runs.emit('run', run('done', 'Stop', null), true);
    await off.flush();
    expect(off.sent).toEqual([]);
  });

  it('suppresses and logs a page for the run a visible client has open, only that run', async () => {
    const presence = new PresenceRegistry();
    const h = await harness({}, { presence });
    const tab = Symbol('tab');
    presence.set(tab, { visible: true, runId: 'r1' });
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true);
    await h.flush();
    expect(h.sent).toEqual([]);
    expect(
      h.db.select().from(notificationLog).where(eq(notificationLog.occurrence, 'r1:question:5')).get()
        ?.outcome,
    ).toBe('suppressed');
    // Leaving the run later does not resurrect the suppressed page.
    presence.set(tab, { visible: true, runId: 'other' });
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), false);
    await h.flush();
    expect(h.sent).toEqual([]);
    // Looking at another run, a hidden tab, or Fleet in general does not suppress a new occurrence.
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 6)), false);
    presence.set(tab, { visible: false, runId: 'r1' });
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 7)), false);
    presence.set(tab, { visible: true, runId: null });
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 8)), false);
    await h.flush();
    expect(h.sent).toHaveLength(3);
  });

  it('retries a failed page once after 60 s, then drops it', async () => {
    vi.useFakeTimers();
    const h = await harness();
    h.failSends(false);
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sent).toHaveLength(1);
    const outcome = () => h.db.select().from(notificationLog).get()?.outcome;
    expect(outcome()).toBe('failed');
    // The same occurrence is not re-sent by a new emit meanwhile.
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), false);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(h.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.sent).toHaveLength(2);
    expect(outcome()).toBe('failed');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(h.sent).toHaveLength(2);
  });

  it('drops the retry when the occurrence is no longer current, the toggle is off, or someone is looking', async () => {
    vi.useFakeTimers();
    const presence = new PresenceRegistry();
    const h = await harness({}, { presence });
    const fail = async (id: number) => {
      h.failSends(false);
      h.runs.emit('run', run('waiting_input', 'Notification', att('question', id)), true);
      await vi.advanceTimersByTimeAsync(0);
    };
    // 1: the run moved on (its attention is another occurrence by the time of the retry).
    await fail(1);
    h.runs.emit('run', run('working', 'PreToolUse', null), false);
    // 2: the toggle is switched off.
    await fail(2);
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 2)), false);
    h.set({ onWaitingInput: false });
    // 3: a visible client opens the run.
    h.set({ onWaitingInput: true });
    await fail(3);
    presence.set(Symbol('tab'), { visible: true, runId: 'r1' });
    const before = h.sent.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sent).toHaveLength(before);
    const outcomes = Object.fromEntries(
      h.db
        .select()
        .from(notificationLog)
        .all()
        .map((r) => [r.occurrence, r.outcome]),
    );
    expect(outcomes['r1:question:3']).toBe('suppressed');
    expect(outcomes['r1:question:1']).toBe('failed');
  });

  it('records the retry as sent when it gets through', async () => {
    vi.useFakeTimers();
    const h = await harness();
    h.failSends(false);
    h.runs.emit('run', run('waiting_input', 'Notification', att('question', 5)), true);
    await vi.advanceTimersByTimeAsync(0);
    h.failSends(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sent).toHaveLength(2);
    expect(h.db.select().from(notificationLog).get()?.outcome).toBe('sent');
  });

  it('prunes log rows older than 30 days', async () => {
    const day = 24 * 60 * 60_000;
    const t0 = Date.parse('2026-10-18T00:00:00Z');
    const h = await harness({}, { now: () => t0 });
    const insert = (occurrence: string, ageDays: number) =>
      h.db
        .insert(notificationLog)
        .values({ occurrence, event: 'waiting_input', sentAt: new Date(t0 - ageDays * day), outcome: 'sent' })
        .run();
    insert('old', 31);
    insert('edge', 29);
    h.service.prune();
    expect(
      h.db
        .select()
        .from(notificationLog)
        .all()
        .map((r) => r.occurrence),
    ).toEqual(['edge']);
  });

  it('explains a waiting-input timeout instead of a generic failure', async () => {
    const h = await harness();
    h.runs.emit('run', run('failed', 'waiting_input_timeout', att('failed', 4), { title: 'Nightly' }), true);
    await h.flush();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.title).toContain('Nightly');
    expect(h.sent[0]!.body).toMatch(/permission/i);
    expect(h.sent[0]!.body).toMatch(/30 minutes/);
  });

  it('says a stalled run may be stuck, through the waiting-input switch', async () => {
    const h = await harness({ onRunFinished: false });
    h.runs.emit('run', run('waiting_input', 'stall_detected', att('stalled', 3), { title: 'Big job' }), true);
    await h.flush();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.event).toBe('waiting_input');
    expect(h.sent[0]!.body).toMatch(/no progress for a long time/);
    expect(h.sent[0]!.body).toMatch(/stuck/i);
  });

  it('asks whether a run paused at its token limit goes on', async () => {
    const h = await harness({ onRunFinished: false });
    const attention = { ...att('token_limit', 3), detail: '2000000/1000000' };
    h.runs.emit('run', run('waiting_input', 'token_limit_reached', attention, { title: 'Big job' }), true);
    await h.flush();
    expect(h.sent[0]!.body).toBe(
      'Run "Big job" is paused at the token limit of its task. Decide whether it goes on.',
    );
  });
});

describe('quiet hours', () => {
  const quietHours = { enabled: true, from: '22:00', to: '08:00', timeZone: 'Europe/Istanbul' };
  /** 23:30 in Istanbul. */
  const NIGHT = Date.parse('2026-10-18T20:30:00Z');
  /** 08:00 in Istanbul. */
  const MORNING = Date.parse('2026-10-19T05:00:00Z');
  const question = (id: string, n: number) =>
    run(
      'waiting_input',
      'Notification',
      { ...att('question', n, null, id), since: '2026-10-18T20:30:00Z' },
      { id, title: id },
    );

  async function night(options: NotificationServiceOptions = {}, db?: Db) {
    let now = NIGHT;
    const h = await harness({ quietHours }, { now: () => now, ...options }, db);
    // The real getRun answers with the status; the fake one only with what was emitted.
    const runs = h.runs as unknown as { getRun: (id: string) => unknown; attentionOf: (r: never) => unknown };
    const raw = runs.getRun;
    runs.getRun = (id) => runs.attentionOf(raw(id) as never);
    return { ...h, at: (time: number) => (now = time) };
  }

  it.each([
    ['22:00', '08:00', '18:59', false],
    ['22:00', '08:00', '19:00', true],
    ['22:00', '08:00', '04:59', true],
    ['22:00', '08:00', '05:00', false],
    ['12:00', '13:30', '09:00', true],
    ['12:00', '13:30', '10:30', false],
  ])('%s to %s in Istanbul covers %s UTC: %s', (from, to, utc, quiet) => {
    expect(isQuiet({ ...quietHours, from, to }, Date.parse(`2026-10-18T${utc}:00Z`))).toBe(quiet);
    expect(isQuiet({ ...quietHours, from, to, enabled: false }, Date.parse(`2026-10-18T${utc}:00Z`))).toBe(
      false,
    );
  });

  it('keeps a page back and sends it as it is when they end, once', async () => {
    const h = await night();
    h.runs.emit('run', question('r1', 5), true);
    h.runs.emit('run', question('r1', 5), true);
    await h.flush();
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toEqual([]);
    expect(h.db.select().from(notificationLog).get()?.outcome).toBe('held');
    h.at(MORNING);
    h.service.releaseHeld();
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent.map((m) => [m.event, m.title])).toEqual([['waiting_input', 'Needs you: r1']]);
    expect(h.db.select().from(notificationLog).get()?.outcome).toBe('sent');
  });

  it('sums up several, what needs a person first, after a restart too and in the chosen language', async () => {
    const before = await night();
    before.service.notifyProject('p1', 'p1:release:1', {
      event: 'release_finished',
      title: 'Release v1 finished',
      body: 'x',
    });
    for (let i = 1; i <= 6; i++) before.runs.emit('run', question(`r${i}`, i), true);
    await before.flush();
    const h = await night({}, before.db);
    for (let i = 1; i <= 6; i++) h.current.set(`r${i}`, question(`r${i}`, i));
    updateFactorySettings(h.db, { language: 'tr' });
    h.at(MORNING);
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toEqual([
      {
        event: 'quiet_hours_over',
        title: 'Sessiz saatlerinizden 7 bildirim',
        body: [1, 2, 3, 4, 5].map((i) => `Sizi bekliyor: r${i}`).join('\n') + '\nve 2 tane daha',
        priority: 'high',
      },
    ]);
  });

  it('keeps back that a schedule could not start, and drops it when that is over by the morning', async () => {
    const h = await night();
    h.db.insert(projects).values({ id: 'p1', name: 'P', slug: 'p', path: '/p', createdAt: new Date() }).run();
    const cron = new CronService(h.db, {} as never);
    const job = (name: string) => {
      const { id } = cron.create({ projectId: 'p1', name, cronExpr: '0 3 * * *', prompt: 'p' });
      h.db.update(scheduledJobs).set({ lastError: 'No room.' }).where(eq(scheduledJobs.id, id)).run();
      h.service.notifySchedule(cron.list().find((j) => j.id === id)!);
      return id;
    };
    const over = job('Backup');
    job('Report');
    await h.flush();
    expect(h.sent).toEqual([]);
    expect(getSetting(h.db, 'notifications.held')).toMatchObject([
      { message: { path: '/projects/p1/settings?tab=schedules' } },
      {},
    ]);
    h.db.update(scheduledJobs).set({ lastError: null }).where(eq(scheduledJobs.id, over)).run();
    h.at(MORNING);
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toMatchObject([
      {
        event: 'schedule_failed',
        title: 'Schedule could not start: Report',
        body: 'No room.',
      },
    ]);
    h.set({ onWaitingInput: false });
    job('Off');
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  it('tells in the morning that the backup failed, unless one was made since', async () => {
    const h = await night();
    const state = (lastError: object | null) => setSetting(h.db, 'backups.state', { since: '', lastError });
    state({ at: '', message: 'No room.' });
    h.service.notifyBackupFailed('No room.');
    await h.flush();
    expect(h.sent).toEqual([]);
    h.at(MORNING);
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toMatchObject([
      { event: 'backup_failed', title: 'The automatic backup failed', body: 'No room.' },
    ]);
  });

  it('forgets a failed backup that was held back once the next one is made', async () => {
    const h = await night();
    h.service.notifyBackupFailed('No room.');
    setSetting(h.db, 'backups.state', { since: '', lastError: null });
    h.at(MORNING);
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toEqual([]);
  });

  it('leaves out what no longer holds: answered, seen, switched off, open on a screen', async () => {
    const presence = new PresenceRegistry();
    const h = await night({ presence });
    h.runs.emit('run', question('answered', 1), true);
    h.runs.emit('run', question('open', 2), true);
    h.runs.emit(
      'run',
      run('done', 'Stop', null, { id: 'seen', stateChangedAt: '2026-10-18T20:30:00Z' }),
      true,
    );
    h.service.notifyProject('p1', 'p1:pull', { event: 'git_pull_stopped', title: 'Pull', body: 'x' });
    await h.flush();
    h.runs.emit('run', run('working', 'PreToolUse', null, { id: 'answered' }), true);
    h.facts({ seenAt: new Date('2026-10-18T21:00:00Z') });
    h.set({ onGitEvents: false });
    presence.set(Symbol('tab'), { visible: true, runId: 'open' });
    h.at(MORNING);
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toEqual([]);
    expect(
      new Set(
        h.db
          .select()
          .from(notificationLog)
          .all()
          .map((r) => r.outcome),
      ),
    ).toEqual(new Set(['suppressed']));
  });

  it('sends what it kept back when they are turned off', async () => {
    const h = await night();
    h.runs.emit('run', question('r1', 5), true);
    await h.flush();
    h.set({ quietHours: { ...quietHours, enabled: false } });
    h.service.releaseHeld();
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  it('does not retry a failed page into them', async () => {
    vi.useFakeTimers();
    const h = await night();
    h.at(NIGHT - 90 * 60_000 - 1_000);
    h.failSends(false);
    h.runs.emit('run', question('r1', 5), true);
    await vi.advanceTimersByTimeAsync(0);
    h.at(NIGHT);
    h.failSends(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sent).toHaveLength(1);
    h.at(MORNING);
    h.service.releaseHeld();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sent).toHaveLength(2);
  });

  it('says a usage limit only when it still stands', async () => {
    const { EventEmitter } = await import('node:events');
    const base = { maxConcurrentRuns: 2, busy: 0, queued: 0, rateLimited: 0 };
    const lane = (id: string, agent: string) => ({
      id,
      agent,
      credential: 'login',
      pool: '*',
      exhaustedAt: '2026-10-18T20:30:00.000Z',
      resetsAt: null,
      resumeAt: '2026-10-19T06:00:00.000Z',
      resetSource: 'hook' as const,
      message: null,
      resumedAt: null,
    });
    const before = lane('w0', 'claude');
    const scheduler = Object.assign(new EventEmitter(), { state: () => ({ ...base, windows: [before] }) });
    let now = NIGHT;
    const service = new NotificationService(openDb(':memory:').db, undefined, scheduler as never, {
      now: () => now,
    });
    service.getSettings = () => ({ ...CFG, onRateLimited: true, onQuotaResumed: true, quietHours });
    const sent: string[] = [];
    service.dispatch = async (_cfg, msg) => {
      sent.push(`${msg.title}: ${msg.body}`);
      return { ok: true, status: 200, error: null };
    };
    // Claude's older limit ends; Antigravity's comes and goes; Codex's stays.
    scheduler.emit('state', { ...base, windows: [before, lane('w1', 'antigravity'), lane('w2', 'codex')] });
    scheduler.emit('state', { ...base, windows: [lane('w2', 'codex')] });
    await new Promise((resolve) => setImmediate(resolve));
    expect(sent).toEqual([]);
    now = MORNING;
    service.releaseHeld();
    await new Promise((resolve) => setImmediate(resolve));
    expect(sent).toEqual([
      '2 notifications from your quiet hours: Claude (all models) quota is back\nCodex (all models) quota reached',
    ]);
  });

  it('hold back that all agents have finished, which is told under no switch', async () => {
    const { EventEmitter } = await import('node:events');
    const scheduler = Object.assign(new EventEmitter(), { state: () => ({ windows: [] }) });
    let now = NIGHT;
    const service = new NotificationService(openDb(':memory:').db, undefined, scheduler as never, {
      now: () => now,
    });
    service.getSettings = () => ({ ...CFG, onWaitingInput: false, onRunFinished: false, quietHours });
    const sent: string[] = [];
    service.dispatch = async (_cfg, msg) => {
      sent.push(`${msg.title}: ${msg.body}`);
      return { ok: true, status: 200, error: null };
    };
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    scheduler.emit('quiet', { quietAt: '2026-10-18T21:00:00.000Z', asking: 0 });
    await flush();
    expect(sent).toEqual([]);
    now = MORNING;
    service.releaseHeld();
    await flush();
    scheduler.emit('quiet', { quietAt: '2026-10-19T09:00:00.000Z', asking: 1 });
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('All agents have finished');
    expect(sent[1]).toContain('Some agents still wait for your answer');
  });

  it('are off by default, are checked, and do not stop a test message', async () => {
    const service = new NotificationService(openDb(':memory:').db, undefined, undefined, {
      now: () => NIGHT,
    });
    expect(service.getSettings().quietHours.enabled).toBe(false);
    for (const wrong of [{ timeZone: 'Nowhere/City' }, { from: '24:00' }, { to: '22:00' }])
      expect(() => service.updateSettings({ quietHours: { ...quietHours, ...wrong } })).toThrow();
    service.updateSettings({ quietHours, url: 'https://ntfy.sh/abc', enabled: true });
    expect(service.getSettings().quietHours).toEqual(quietHours);
    const sent = vi.fn(async () => ({ ok: true, status: 200, error: null }));
    service.dispatch = sent;
    await service.sendTest();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationService factory pause', () => {
  it('pages when a factory chain pauses, once per pause, under the "waiting on you" switch', async () => {
    const h = await harness({ onRunFinished: false });
    const r = run('failed', 'factory_chain_paused', null, { title: 'DP-3: Build the APK' });
    const message =
      '2 ticket runs failed in a row; the factory paused — fix the cause and turn on Start ready tasks automatically';
    h.runs.emit('note', r, 'retry_scheduled', {});
    await h.flush();
    expect(h.sent).toEqual([]);
    h.runs.emit('note', r, 'factory_chain_paused', { reason: 'failed_in_a_row', message });
    await h.flush();
    expect(h.sent).toEqual([
      {
        event: 'factory_paused',
        title: 'Factory paused: DP-3: Build the APK',
        body: message,
        priority: 'high',
      },
    ]);
    // The same pause again (another emit of the same note) does not page twice.
    h.runs.emit('note', r, 'factory_chain_paused', { reason: 'failed_in_a_row', message });
    await h.flush();
    expect(h.sent).toHaveLength(1);
    h.set({ onWaitingInput: false });
    h.runs.emit('note', r, 'factory_chain_paused', { reason: 'failed_in_a_row', message });
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });
});

describe('NotificationService quota lanes', () => {
  it('pages once per lane that runs out and once when it is back, naming the lane', async () => {
    const { EventEmitter } = await import('node:events');
    const base = { maxConcurrentRuns: 2, busy: 1, queued: 0, rateLimited: 1 };
    const lane = (id: string, agent: string, pool: string, credential = 'login') => ({
      id,
      agent,
      credential,
      pool,
      exhaustedAt: '2026-10-16T10:00:00.000Z',
      resetsAt: '2026-10-16T15:00:00.000Z',
      resumeAt: '2026-10-16T15:01:00.000Z',
      resetSource: 'hook' as const,
      message: 'limit reached',
      resumedAt: null,
    });
    const scheduler = Object.assign(new EventEmitter(), {
      state: () => ({ ...base, window: null, windows: [] }),
    });
    const service = new NotificationService(openDb(':memory:').db, undefined, scheduler as never);
    const sent: { event: string; title: string; body: string }[] = [];
    service.getSettings = () =>
      ({
        enabled: true,
        provider: 'webhook',
        url: 'http://127.0.0.1:9/unused',
        token: null,
        onRateLimited: true,
        onQuotaResumed: true,
        onWaitingInput: true,
        onRunFinished: true,
        onGitEvents: true,
        onNewVersion: true,
        baseUrl: '',
        quietHours: { enabled: false, from: '22:00', to: '08:00', timeZone: 'UTC' },
      }) satisfies NotificationSettings;
    service.dispatch = async (_cfg, msg) => {
      sent.push({ event: msg.event, title: msg.title, body: msg.body });
      return { ok: true, status: 200, error: null };
    };
    const emit = async (windows: ReturnType<typeof lane>[]) => {
      scheduler.emit('state', { ...base, window: windows[0] ?? null, windows });
      await new Promise((resolve) => setImmediate(resolve));
    };
    const agy = lane('w1', 'antigravity', '*');
    const opus = lane('w2', 'claude', 'opus');

    await emit([agy]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: 'rate_limited', title: 'Antigravity (all models) quota reached' });
    expect(sent[0]!.body).toContain('other providers keep running');
    // The same lane again (e.g. a refined reset time) does not page twice; a second lane does.
    await emit([agy]);
    await emit([agy, opus]);
    expect(sent.map((s) => s.title)).toEqual([
      'Antigravity (all models) quota reached',
      'Claude (opus) quota reached',
    ]);
    await emit([opus]);
    expect(sent.at(-1)).toMatchObject({
      event: 'quota_resumed',
      title: 'Antigravity (all models) quota is back',
    });
    await emit([]);
    expect(sent.at(-1)).toMatchObject({ event: 'quota_resumed', title: 'Claude (opus) quota is back' });
    expect(sent).toHaveLength(4);
  });

  it('sends a usage limit again that did not get through', async () => {
    vi.useFakeTimers();
    try {
      const { EventEmitter } = await import('node:events');
      const base = { maxConcurrentRuns: 2, busy: 0, queued: 0, rateLimited: 1, window: null };
      const scheduler = Object.assign(new EventEmitter(), { state: () => ({ ...base, windows: [] }) });
      const { db } = openDb(':memory:');
      const service = new NotificationService(db, undefined, scheduler as never);
      const settings = service.getSettings();
      service.getSettings = () => ({ ...settings, enabled: true, url: 'http://127.0.0.1:9/unused' });
      let ok = false;
      const sent: string[] = [];
      service.dispatch = async (_cfg, msg) => {
        sent.push(msg.title);
        return ok ? { ok, status: 200, error: null } : { ok, status: null, error: 'away' };
      };
      const window = {
        id: 'w1',
        agent: 'claude',
        credential: 'login',
        pool: '*',
        exhaustedAt: '2026-10-16T10:00:00.000Z',
        resetsAt: null,
        resumeAt: '2026-10-16T15:01:00.000Z',
        resetSource: 'hook' as const,
        message: 'limit reached',
        resumedAt: null,
      };
      scheduler.emit('state', { ...base, windows: [window] });
      await vi.advanceTimersByTimeAsync(0);
      const outcome = () => db.select().from(notificationLog).get()?.outcome;
      expect(outcome()).toBe('failed');
      ok = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(2);
      expect(outcome()).toBe('sent');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a window refined in place to one model pool neither pages again nor says the lane is back', async () => {
    const { EventEmitter } = await import('node:events');
    const base = { maxConcurrentRuns: 2, busy: 1, queued: 0, rateLimited: 1 };
    const window = (pool: string) => ({
      id: 'w1',
      agent: 'claude',
      credential: 'login',
      pool,
      exhaustedAt: '2026-10-16T10:00:00.000Z',
      resetsAt: '2026-10-16T15:00:00.000Z',
      resumeAt: '2026-10-16T15:01:00.000Z',
      resetSource: 'hook' as const,
      message: 'limit reached',
      resumedAt: null,
    });
    const scheduler = Object.assign(new EventEmitter(), {
      state: () => ({ ...base, window: null, windows: [] }),
    });
    const service = new NotificationService(openDb(':memory:').db, undefined, scheduler as never);
    const sent: string[] = [];
    service.getSettings = () =>
      ({
        enabled: true,
        provider: 'webhook',
        url: 'http://127.0.0.1:9/unused',
        token: null,
        onRateLimited: true,
        onQuotaResumed: true,
        onWaitingInput: true,
        onRunFinished: true,
        onGitEvents: true,
        onNewVersion: true,
        baseUrl: '',
        quietHours: { enabled: false, from: '22:00', to: '08:00', timeZone: 'UTC' },
      }) satisfies NotificationSettings;
    service.dispatch = async (_cfg, msg) => {
      sent.push(msg.title);
      return { ok: true, status: 200, error: null };
    };
    const emit = async (windows: ReturnType<typeof window>[]) => {
      scheduler.emit('state', { ...base, window: windows[0] ?? null, windows });
      await new Promise((resolve) => setImmediate(resolve));
    };

    await emit([window('*')]);
    await emit([window('opus')]);
    expect(sent).toEqual(['Claude (all models) quota reached']);
    await emit([]);
    expect(sent).toEqual(['Claude (all models) quota reached', 'Claude (opus) quota is back']);
  });
});

describe('NotificationService on a real RunService', () => {
  it('pages exactly once, with the held text, when the completion gate holds a done run', async () => {
    const { createTestApp, setupAndLogin, authHeaders } = await import('./test-utils.js');
    const { runs } = await import('./db/schema.js');
    const t = await createTestApp();
    try {
      const cookie = await setupAndLogin(t.app);
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Int', initGit: false },
        headers: authHeaders(cookie),
      });
      const projectId = res.json().project.id as string;
      const now = new Date();
      t.db
        .insert(runs)
        .values({
          id: 'run-int',
          projectId,
          agent: 'claude',
          state: 'done',
          worktreePath: '/tmp/x',
          hookTokenHash: 'h',
          stateChangedAt: now,
          createdAt: now,
          title: 'DP-3',
        })
        .run();
      // A real done run has the event that moved it there; the pipeline notes after it decide the hold.
      t.db
        .insert(runEvents)
        .values({ runId: 'run-int', ts: now, source: 'hook', type: 'Stop', state: 'done', payload: null })
        .run();
      const service = new NotificationService(t.db, t.runs, undefined, {
        now: () => new Date().setUTCHours(0, 1, 0, 0),
      });
      service.getSettings = () => ({ ...CFG, onRunFinished: false });
      const sent: { body: string }[] = [];
      service.dispatch = async (_cfg, msg) => {
        sent.push({ body: msg.body });
        return { ok: true, status: 200, error: null };
      };
      t.runs.note('run-int', 'completion_missing', {});
      await new Promise((resolve) => setImmediate(resolve));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toContain('No completion signal');
      t.runs.note('run-int', 'completion_nudged', {});
      await new Promise((resolve) => setImmediate(resolve));
      expect(sent).toHaveLength(1);
      // The next one falls into quiet hours: it goes when they are over, as the run still waits.
      const quiet = (enabled: boolean) => () => ({
        ...CFG,
        quietHours: { enabled, from: '00:00', to: '23:59', timeZone: 'UTC' },
      });
      service.getSettings = quiet(true);
      t.runs.note('run-int', 'completion_blocked', { blockers: ['Which store?'] });
      await new Promise((resolve) => setImmediate(resolve));
      expect(sent).toHaveLength(1);
      service.getSettings = quiet(false);
      service.releaseHeld();
      await new Promise((resolve) => setImmediate(resolve));
      expect(sent).toHaveLength(2);
      expect(sent[1]!.body).toContain('Which store?');
      service.stop();
    } finally {
      await t.close();
    }
  });
});

describe('NotificationService on real hooks', () => {
  it("a wait entered without a Notification (StopFailure) and Claude's later idle reminder are one occurrence, one page", async () => {
    const { createHash } = await import('node:crypto');
    const { createTestApp, setupAndLogin, authHeaders } = await import('./test-utils.js');
    const { runs } = await import('./db/schema.js');
    const t = await createTestApp();
    try {
      const cookie = await setupAndLogin(t.app);
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Hooks', initGit: false },
        headers: authHeaders(cookie),
      });
      const projectId = res.json().project.id as string;
      const now = new Date();
      const hookTokenHash = createHash('sha256').update('tok').digest('hex');
      t.db
        .insert(runs)
        .values({
          id: 'run-sf',
          projectId,
          agent: 'claude',
          state: 'working',
          worktreePath: '/tmp/x',
          hookTokenHash,
          stateChangedAt: now,
          createdAt: now,
          title: 'SF',
        })
        .run();
      const service = new NotificationService(t.db, t.runs, undefined, { now: () => now.getTime() - 1000 });
      service.getSettings = () => ({ ...CFG, onRunFinished: false });
      const sent: { body: string }[] = [];
      service.dispatch = async (_cfg, msg) => {
        sent.push({ body: msg.body });
        return { ok: true, status: 200, error: null };
      };
      const hook = (event: string, payload: Record<string, unknown>) =>
        t.runs.ingestHook(
          { runId: 'run-sf', event: event as never, receivedAt: new Date().toISOString(), payload },
          'tok',
        );
      hook('StopFailure', { error: 'invalid_request', message: 'Prompt is too long' });
      await new Promise((resolve) => setImmediate(resolve));
      const first = t.runs.getRun('run-sf');
      expect(first.state).toBe('waiting_input');
      expect(first.attention?.reason).toBe('question');
      hook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
      await new Promise((resolve) => setImmediate(resolve));
      const second = t.runs.getRun('run-sf');
      expect(second.attention?.occurrence).toBe(first.attention?.occurrence);
      expect(second.attention?.since).toBe(first.attention?.since);
      expect(sent).toHaveLength(1);
      service.stop();
    } finally {
      await t.close();
    }
  });
});

describe('NotificationService.notifyProject', () => {
  const message = {
    event: 'git_pull_stopped' as const,
    title: 'Pull stopped on main: conflict',
    body: 'a.txt',
    priority: 'high' as const,
  };

  it('pages once per occurrence, even while someone watches a run, and not when the switch is off', async () => {
    const h = await harness({}, { presence: { isWatched: () => true } });
    h.service.notifyProject('p1', 'p1:pull:conflict:abc', message);
    h.service.notifyProject('p1', 'p1:pull:conflict:abc', message);
    await h.flush();
    expect(h.sent.map((m) => m.title)).toEqual(['Pull stopped on main: conflict']);
    h.service.notifyProject('p1', 'p1:pull:conflict:def', message);
    await h.flush();
    expect(h.sent).toHaveLength(2);
    h.set({ onGitEvents: false });
    h.service.notifyProject('p1', 'p1:pull:conflict:ghi', message);
    await h.flush();
    expect(h.sent).toHaveLength(2);
  });

  it('tells of a new version unless that is switched off', async () => {
    const h = await harness();
    h.service.notifyNewVersion({ version: '1.2.0' });
    await h.flush();
    expect(h.sent.map((m) => m.title)).toEqual(['Emberline 1.2.0 is out']);
    h.set({ onNewVersion: false });
    h.service.notifyNewVersion({ version: '1.3.0' });
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  it('reads stored settings without the git switch as on', async () => {
    const h = await harness();
    const { db } = h;
    const fresh = new NotificationService(db);
    const { setSetting } = await import('./db/index.js');
    // Settings stored before the switch existed have no such key.
    const legacy = {
      enabled: true,
      provider: 'ntfy',
      url: 'http://x',
      token: null,
      onRateLimited: true,
      onQuotaResumed: true,
      onWaitingInput: true,
      onRunFinished: false,
    };
    setSetting(db, 'notifications.config', legacy);
    expect(fresh.getSettings().onGitEvents).toBe(true);
    setSetting(db, 'notifications.config', { ...legacy, onGitEvents: false });
    expect(fresh.getSettings().onGitEvents).toBe(false);
  });
});

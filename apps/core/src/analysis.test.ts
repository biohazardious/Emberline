import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  AnalysesView,
  Analysis,
  AnalysisSettingsView,
  AnalysisSummary,
  StartAnalysisBody,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLines } from './analysis/changes.js';
import { codeFindings, packageFindings } from './analysis/findings.js';
import { explainPrompt, readAnswer, readPrompt, wholeProject } from './analysis/reader.js';
import { Scanners } from './analysis/scanners.js';
import { type AnalysisDeps, AnalysisService } from './analysis/service.js';
import { unsavedTurns } from './usage/unsaved-answers.js';
import { analyses, analysisFindings, tickets } from './db/schema.js';
import { type AgentHarness, startAgentHarness, wgit } from './test-agent-harness.js';
import { seedForgeAccount } from './test-utils.js';

// Put together here, so that no scanner takes this file for a leak.
const KEY = ['ghp', 'q8Zr4Lw2Xc9Vb7Nm5Kj3Hg1Fd6Sa0PoIuYtR'].join('_');

const pkg = (fields: object = {}) => ({
  file: 'package-lock.json',
  id: 'CVE-1',
  name: 'left',
  version: '1.2.0',
  fixed: '1.2.5, 2.0.1',
  severity: 'HIGH',
  title: 'left: goes wrong',
  ...fields,
});

describe('what scanners found, in plain words', () => {
  it('makes one thing to do of all that is known about a package', () => {
    const [found, ...rest] = packageFindings([
      pkg(),
      pkg({ id: 'CVE-2', severity: 'CRITICAL', fixed: '1.3.0', title: 'left: runs code' }),
    ]);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({
      level: 'urgent',
      problem: 'The package left 1.2.0 has 2 known vulnerabilities.',
      fix: 'Update left to 1.3.0 or later.',
      why: 'The most serious one: left: runs code',
    });
    expect(packageFindings([pkg({ fixed: '' })])[0]!.fix).toMatch(/no fixed version yet/);
    expect(packageFindings([pkg({ fixed: '2.0.1' })])[0]!.fix).toContain('2.0.1');
    expect(packageFindings([pkg(), pkg({ id: 'CVE-3', fixed: '' })])[0]!.fix).toMatch(/some of them/);
  });

  it('puts one weakness in one file together, and takes tests less seriously', () => {
    const one = {
      rule: 'a.b.raw-html',
      file: 'src/a.js',
      line: 9,
      severity: 'ERROR',
      confidence: 'HIGH',
      impact: 'HIGH',
      likelihood: 'HIGH',
      cwe: [79],
      message: 'Raw HTML.',
    };
    const found = codeFindings([one, { ...one, line: 4, rule: 'a.c.write' }, { ...one, file: 'test/a.js' }]);
    expect(found.map((f) => [f.file, f.line, f.level])).toEqual([
      ['src/a.js', 4, 'urgent'],
      ['test/a.js', 9, 'important'],
    ]);
    expect(found[0]!.detail).toBe('write, raw-html · :4, :9');
  });

  it('does not let an agent answer in another form', () => {
    const one = { level: 'minor', problem: 'a', fix: 'b', why: 'c', file: null, line: null, earlier: null };
    expect(readAnswer({ findings: [one, { problem: 'half' }], fixed: [] })).toMatchObject({
      findings: [{ problem: 'a' }],
    });
    expect(readAnswer({ findings: [{ problem: 'half' }], fixed: [] })).toBeNull();
    expect(readAnswer({ findings: [], opened: ['a.js'] })).toEqual({ findings: [], fixed: [] });
    expect(readAnswer({ findings: [], fixed: [3] })).toBe('unread');
    expect(readAnswer('nothing')).toBeNull();
    const asked = readPrompt(
      'bugs',
      [
        { id: 4, problem: 'Old one', file: 'a.js', hidden: false },
        { id: 5, problem: 'Unwanted', file: null, hidden: true },
      ],
      [],
      'Türkçe',
    );
    expect(asked).toMatch(
      /Türkçe[\s\S]*4\. Old one \(a\.js\)[\s\S]*leaves these as they are[^\n]*\n5\. Unwanted/,
    );
    expect(explainPrompt([], 'English')).toContain('English');
  });

  it('names what every other topic found, however full they are', () => {
    const others = Array.from({ length: 100 }, (_, i) => ({
      problem: `Problem ${i}.`,
      file: null,
      line: null,
    }));
    const asked = readPrompt('ideas', [], others, 'English');
    expect(asked).toContain('at most 25,');
    expect(asked).toContain('a limit and no goal');
    expect(asked).toContain('- Problem 99.');
  });
});

describe('the versions of the scanners', () => {
  const DAY = 24 * 60 * 60_000;
  const now = Date.parse('2026-12-28T12:00:00Z');
  const release = (version: string, days: number, more: object = {}) => ({
    tag_name: `v${version}`,
    published_at: new Date(now - days * DAY).toISOString(),
    assets: ['x64', 'arm64'].map((arch) => ({
      name: `gitleaks_${version}_linux_${arch}.tar.gz`,
      browser_download_url: `https://github.com/gitleaks/gitleaks/releases/download/v${version}/${arch}`,
      digest: `sha256:${'a'.repeat(64)}`,
    })),
    ...more,
  });
  const latest = async (releases: object[]) => {
    const toolsDir = mkdtempSync(path.join(tmpdir(), 'scanners-'));
    const folder = path.join(toolsDir, 'scanners', 'gitleaks', '1.0.0');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, '.ok'), '');
    // Half an install does not count.
    mkdirSync(path.join(toolsDir, 'scanners', 'gitleaks', '9.0.0'));
    try {
      const scanners = new Scanners({ toolsDir, now: () => now, fetch: async () => Response.json(releases) });
      expect(scanners.installed('gitleaks')).toBe('1.0.0');
      return (await scanners.updateItems())[0]!;
    } finally {
      rmSync(toolsDir, { recursive: true, force: true });
    }
  };

  it('leaves a release alone until it has been out for some days', async () => {
    expect(await latest([release('1.3.0', 1), release('1.2.0', 5), release('1.1.0', 50)])).toMatchObject({
      installed: '1.0.0',
      latest: '1.2.0',
      state: 'update_available',
    });
    expect((await latest([release('1.3.0', 1)])).latest).toBe('1.3.0');
  });

  it('takes no release without a checksum, from elsewhere, or that is only a preview', async () => {
    const elsewhere = release('1.4.0', 9);
    elsewhere.assets.forEach((a) => (a.browser_download_url = 'https://example.com/x'));
    const unsigned = release('1.5.0', 9);
    unsigned.assets.forEach((a) => (a.digest = ''));
    const found = await latest([
      elsewhere,
      unsigned,
      release('1.6.0', 9, { prerelease: true }),
      release('1.0.0', 9),
    ]);
    expect(found).toMatchObject({ latest: '1.0.0', state: 'up_to_date' });
  });
});

describe('an analysis of a project', { timeout: 40_000 }, () => {
  let h: AgentHarness;
  let shop: { id: string; path: string };
  let tools: string;

  const program = (file: string, script: string) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  };
  /** A stand-in that prints this, whatever it is asked. */
  const scanner = (id: string, output: unknown, before = '') => {
    const folder = path.join(tools, 'scanners', id, '1.0.0');
    const answer = path.join(tools, `${id}.json`);
    writeFileSync(answer, JSON.stringify(output));
    program(path.join(folder, 'bin', id), `${before}\ncat "${answer}"`);
    writeFileSync(path.join(folder, '.ok'), '');
  };
  const agent = (output: unknown, before = '') => {
    writeFileSync(
      path.join(tools, 'agent.json'),
      JSON.stringify({
        structured_output: { opened: ['cart.js'], ...(output as object) },
        usage: { input_tokens: 90, output_tokens: 10 },
      }),
    );
    program(
      path.join(tools, 'bin', 'claude'),
      `cat > "${tools}/asked"; printf '%s\\n' "$@" > "${tools}/args"; ${before}\ncat "${tools}/agent.json"`,
    );
  };
  const url = (rest = '') => `/api/projects/${shop.id}/analyses${rest}`;
  const ok = async <T>(...call: Parameters<AgentHarness['api']>): Promise<T> => {
    const res = await h.api(...call);
    expect(res.statusCode, res.body).toBeLessThan(300);
    return res.json<T>();
  };
  const view = () => ok<AnalysesView>('GET', url());
  const report = (id: number) => ok<Analysis>('GET', url(`/${id}`));
  const begin = (body: StartAnalysisBody) => ok<AnalysisSummary>('POST', url(), { scope: 'full', ...body });
  const over = async (id: number): Promise<Analysis> => {
    await expect
      .poll(async () => (await report(id)).state, { timeout: 20_000, interval: 30 })
      .not.toBe('running');
    return report(id);
  };
  const look = async (body: StartAnalysisBody) => over((await begin(body)).id);
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(shop.path, name), text);
    wgit(shop.path, 'add', '-A');
    wgit(shop.path, 'commit', '-q', '-m', 'Change');
  };
  const trivy = (...found: object[]) =>
    scanner('trivy', {
      Results: [
        {
          Target: 'package-lock.json',
          Vulnerabilities: found.map((f) => ({
            VulnerabilityID: 'CVE-1',
            PkgName: 'left',
            InstalledVersion: '1.2.0',
            FixedVersion: '1.2.5',
            Severity: 'HIGH',
            Title: 'left: goes wrong',
            ...f,
          })),
        },
        { Target: 'ignored/package-lock.json', Vulnerabilities: [{ VulnerabilityID: 'CVE-9' }] },
      ],
    });
  const thought = (fields: object = {}) => ({
    level: 'important',
    problem: 'The cart forgets what is in it.',
    fix: 'Keep it on the server.',
    why: 'It is only held in memory.',
    file: 'cart.js',
    line: 3,
    earlier: null,
    ...fields,
  });

  /** One beside that of the app, as after a restart. */
  const secondService = (notify?: AnalysisDeps['notify']) =>
    new AnalysisService({
      db: h.t.db,
      tickets: h.t.tickets,
      runs: h.t.runs,
      forge: h.t.forge,
      scanners: new Scanners(),
      ptyd: h.t.ptyd,
      installed: () => true,
      windows: () => [],
      notify,
    });

  beforeEach(async () => {
    tools = mkdtempSync(path.join(tmpdir(), 'analysis-tools-'));
    vi.stubEnv('EMBERLINE_TOOLS_DIR', tools);
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    vi.stubEnv('EMBERLINE_CLAUDE_COMMAND', path.join(tools, 'bin', 'claude'));
    vi.stubGlobal('fetch', async () => {
      throw new Error('no network here');
    });
    agent({ findings: [], fixed: [] });
    h = await startAgentHarness();
    h.t.scheduler.dispose();
    shop = await h.gitProject('Shop web');
    commit({ 'package-lock.json': '{}', 'cart.js': '\n\nlet cart;\n', '.gitignore': 'ignored\n' });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await h.close();
    rmSync(tools, { recursive: true, force: true });
  });

  it('scans without an agent, and says what is gone since the last time', async () => {
    trivy({}, { PkgName: 'right', Severity: 'CRITICAL' });
    const first = await look({ topics: ['packages'] });
    expect(first).toMatchObject({
      state: 'done',
      steps: [{ topic: 'packages', state: 'done', found: 2, nothing: false, by: 'Trivy' }],
      counts: { urgent: 1, important: 1, minor: 0 },
      closed: null,
      tokens: 0,
    });
    expect(first.findings.map((f) => f.problem)).toEqual([
      'The package right 1.2.0 has a known vulnerability.',
      'The package left 1.2.0 has a known vulnerability.',
    ]);
    expect(first.findings[0]).toMatchObject({ area: 'security', sensitive: true, file: 'package-lock.json' });

    trivy({});
    const second = await look({ topics: ['packages'] });
    expect(second).toMatchObject({ closed: 1, counts: { urgent: 0, important: 1 } });
    expect((await view()).analyses.map((a) => a.id)).toEqual([second.id, first.id]);
    expect((await view()).last).toEqual({
      topics: ['packages'],
      explain: false,
      route: null,
      startWork: 'none',
      scope: 'full',
    });
  });

  it('never tells the key that was found, and whether it is still there', async () => {
    commit({ 'config.js': `\nconst token = '${KEY}';\n`, 'old.js': 'gone' });
    const leak = (File: string, Secret: string) => ({
      RuleID: 'github-pat',
      Description: 'x',
      StartLine: 1,
      Match: `token = '${Secret}'`,
      Secret,
      File,
      Commit: 'abcdef1234567890',
      Date: '2026-12-01T00:00:00Z',
    });
    scanner('gitleaks', [leak('config.js', KEY), leak('config.js', KEY), leak('old.js', `${KEY}x`)]);
    const { findings } = await look({ topics: ['keys'] });
    expect(findings).toMatchObject([
      { level: 'urgent', file: 'config.js', line: 2, problem: 'A key is in the code: github pat.' },
      { level: 'important', file: 'old.js', line: null },
    ]);
    expect(JSON.stringify(findings)).not.toContain(KEY.slice(4, 14));
  });

  it('lets an agent read the project, and remembers what the person did with a finding', async () => {
    agent({
      findings: [thought(), thought({ problem: 'It crashes.', level: 'urgent', file: null })],
      fixed: [],
    });
    const first = await look({ topics: ['bugs'] });
    expect(first).toMatchObject({ tokens: 100, steps: [{ topic: 'bugs', state: 'done', found: 2 }] });
    // Its agent keeps no log of it, so the usage page counts it from here.
    expect(unsavedTurns(h.t.db, 0).claude).toMatchObject([{ tokens: { input: 90, output: 10 } }]);
    expect(readFileSync(path.join(tools, 'args'), 'utf8')).toContain('Read,Glob,Grep');
    const [crash, cart] = first.findings;
    expect(crash).toMatchObject({ problem: 'It crashes.', line: null, sensitive: false });
    const hidden = await ok<Analysis>('PATCH', url(`/${first.id}/findings/${cart!.id}`), {
      hidden: true,
      reason: 'It is only a demo.',
    });
    expect(hidden.counts).toEqual({ urgent: 1, important: 0, minor: 0 });

    // One is reported again in other words, the hidden one all the same.
    agent({
      findings: [
        thought({ problem: 'It still crashes.', earlier: crash!.id }),
        thought({ problem: 'The cart again.', earlier: cart!.id }),
      ],
      fixed: [],
    });
    const second = await look({ topics: ['bugs'] });
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toContain(`${crash!.id}. It crashes.`);
    expect(second.closed).toBe(0);
    expect(second.findings.map((f) => [f.problem, f.hidden, f.leftReason])).toEqual([
      ['It still crashes.', false, null],
      ['The cart again.', true, 'It is only a demo.'],
    ]);
    expect(second.fresh).toEqual({ urgent: 0, important: 0, minor: 0 });

    // What it says nothing of stays; what it calls fixed goes.
    const [crash2] = second.findings;
    agent({ findings: [], fixed: [] });
    expect((await look({ topics: ['bugs'] })).findings).toHaveLength(2);
    const now = (await view()).analyses[0]!.id;
    const again = (await report(now)).findings.find((f) => f.problem === crash2!.problem)!;
    agent({ findings: [], fixed: [again.id] });
    expect(await look({ topics: ['bugs'] })).toMatchObject({ closed: 1, counts: { important: 0 } });
  });

  it('reads only what changed since the last time, when that is enough', async () => {
    agent({ findings: [thought()], fixed: [] });
    const asked = () => readFileSync(path.join(tools, 'asked'), 'utf8');
    const first = await look({ topics: ['bugs', 'ideas'], scope: 'changes' });
    expect(first.fresh).toBeNull();
    expect(first.steps[0]!.changed).toBeUndefined();
    expect(asked()).toContain('as a whole and find');
    // An idea is no fault.
    expect(first).toMatchObject({ counts: { important: 1 }, ideas: 1 });
    expect((await view()).canCompare).toBe(true);

    rmSync(path.join(tools, 'asked'));
    const same = await look({ topics: ['bugs'], scope: 'changes' });
    expect(same).toMatchObject({ tokens: 0, closed: 0, steps: [{ changed: 0, found: 1 }] });
    expect(same.findings[0]!.by).toBe(first.findings[0]!.by);
    expect(existsSync(path.join(tools, 'asked'))).toBe(false);

    commit({ 'cart.js': '\n\nlet cart;\ncart = 1;\ncart = 2;\n' });
    writeFileSync(path.join(shop.path, 'new.js'), 'x');
    agent({ findings: [thought({ problem: 'It is always 2.', line: 5 })], fixed: [] });
    const next = await look({ topics: ['bugs', 'speed'], scope: 'changes' });
    expect(next).toMatchObject({
      steps: [{ changed: 2, found: 2 }, { topic: 'speed' }],
      // Nobody looked for what is slow before.
      fresh: { important: 2 },
      counts: { important: 3 },
    });
    expect(next.steps[1]!.changed).toBeUndefined();
    expect(next.findings.find((f) => f.problem === 'It is always 2.')!.fresh).toBe(true);
    expect(next.findings.find((f) => f.topic === 'bugs' && f.line === 3)!.fresh).toBe(false);
    await look({ topics: ['bugs'], scope: 'full' });
    expect(asked()).toContain('as a whole and find');
  });

  it('does not take work that waits to be committed for a change twice', async () => {
    agent({ findings: [thought()], fixed: [] });
    writeFileSync(path.join(shop.path, 'cart.js'), 'let cart;\ncart = 3;\n');
    writeFileSync(path.join(shop.path, 'notes.js'), 'x');
    await look({ topics: ['bugs'] });
    await sleep(20);

    rmSync(path.join(tools, 'asked'));
    const same = await look({ topics: ['bugs'], scope: 'changes' });
    expect(same.steps).toMatchObject([{ changed: 0 }]);
    expect(existsSync(path.join(tools, 'asked'))).toBe(false);
    await sleep(20);

    writeFileSync(path.join(shop.path, 'notes.js'), 'y');
    const next = await look({ topics: ['bugs'], scope: 'changes' });
    expect(next.steps).toMatchObject([{ changed: 1 }]);
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toContain('notes.js');
  });

  it('tells an agent where the new lines are', () => {
    const diff = [
      'diff --git a/a.js b/a.js',
      '--- a/a.js',
      '+++ b/a.js',
      '@@ -3 +3,2 @@ function x',
      '-old',
      '+++ b/not-a-file.js',
      '+new',
      '@@ -9,2 +9,0 @@',
      '-x',
      '-y',
      '--- a/gone.js',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-z',
      '--- /dev/null',
      '+++ b/with space.js\t',
      '@@ -0,0 +1 @@',
      '+q',
      '\\ No newline at end of file',
    ].join('\n');
    expect([...newLines(diff)]).toEqual([
      ['a.js', '3-4, after 9'],
      ['with space.js', '1'],
    ]);
  });

  it('gives a small project to a local model in one piece', async () => {
    const files = ['cart.js', '.env', 'package-lock.json', 'gone.js'];
    writeFileSync(path.join(shop.path, 'cart.js'), 'let cart;\ncart = [];\n');
    writeFileSync(path.join(shop.path, '.env'), 'SECRET=1');
    writeFileSync(path.join(shop.path, 'package-lock.json'), '{}');
    expect(await wholeProject(shop.path, files, 1_000)).toMatch(/=== cart\.js\n1 let cart;\n2 cart = \[\];$/);
    expect(await wholeProject(shop.path, files, 100)).toBeNull();
    expect(await wholeProject(shop.path, null, 1_000)).toBeNull();
  });

  it('says a thing once, whoever finds it', async () => {
    trivy({});
    agent({ findings: [thought(), thought({ line: 9 })], fixed: [] });
    const { findings } = await look({ topics: ['packages', 'bugs'] });
    expect(findings.filter((f) => f.topic === 'bugs')).toHaveLength(1);
    await look({ topics: ['bugs', 'speed'] });
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toMatch(
      /leave them out.*\n- The cart forgets.*\(cart\.js:3\)/,
    );
  });

  it('carries what is done in an older report over to the newer one', async () => {
    trivy({});
    const old = await look({ topics: ['packages'] });
    const newer = await look({ topics: ['packages'] });
    await ok('POST', url(`/${old.id}/tasks`), { findings: [old.findings[0]!.id] });
    await ok('PATCH', url(`/${old.id}/findings/${old.findings[0]!.id}`), { hidden: true });
    expect((await report(newer.id)).findings).toMatchObject([
      { hidden: true, task: { key: expect.any(String) } },
    ]);
  });

  it('puts what the scanners found into the words of an agent', async () => {
    trivy({});
    agent(
      {},
      `id=$(grep -o '"id":[0-9]*' "${tools}/asked" | head -1 | cut -d: -f2); ` +
        `echo '{"structured_output":{"findings":[{"id":'$id',"level":"minor","problem":"Harmless here.","fix":"Update it some day.","why":"Only a tool uses it."},{"id":999,"level":"urgent","problem":"x","fix":"x","why":"x"}]}}'; exit 0`,
    );
    const { findings, steps } = await look({ topics: ['packages'], explain: true });
    expect(steps.map((s) => [s.topic, s.state])).toEqual([
      ['packages', 'done'],
      ['explain', 'done'],
    ]);
    expect(findings).toMatchObject([
      {
        level: 'minor',
        problem: 'The package left 1.2.0 has a known vulnerability.',
        fix: 'Update left to 1.2.5 or later.',
        why: 'Only a tool uses it.',
      },
    ]);
  });

  /** What Semgrep finds: this weakness, on these lines. */
  const semgrep = (...found: { path?: string; cwe?: number; lines: number[] }[]) =>
    scanner('semgrep', {
      results: found.flatMap(({ path: file = 'cart.js', cwe = 79, lines }) =>
        lines.map((line) => ({
          check_id: 'a.raw-html',
          path: file,
          start: { line },
          extra: {
            severity: 'WARNING',
            message: 'Raw HTML.',
            metadata: { cwe: [`CWE-${cwe}: x`], confidence: 'HIGH', impact: 'HIGH', likelihood: 'HIGH' },
          },
        })),
      ),
      errors: [],
      paths: { scanned: ['cart.js'] },
    });
  /** An agent that says the same of everything it is asked about. */
  const judges = (falseAlarm: boolean, reason: string | null) => {
    writeFileSync(
      path.join(tools, 'judge.cjs'),
      `const [, , asked, verdict] = process.argv;
      const ids = [...require('fs').readFileSync(asked, 'utf8').matchAll(/"id":(\\d+)/g)].map((m) => Number(m[1]));
      const say = (id) => ({ id, level: 'important', problem: 'P.', fix: 'F.', why: 'W.', ...JSON.parse(verdict) });
      console.log(JSON.stringify({ structured_output: { findings: ids.map(say) } }));`,
    );
    agent(
      {},
      `"${process.execPath}" "${tools}/judge.cjs" "${tools}/asked" '${JSON.stringify({ falseAlarm, reason })}'; exit 0`,
    );
  };
  const alarms = ({ findings }: Analysis) => findings.map((f) => [f.falseAlarm, f.judge, f.alarmReason]);

  it('puts false alarms aside, with the reason, and starts no agent on them', async () => {
    trivy({});
    semgrep({ lines: [3] }, { path: 'old.js', cwe: 798, lines: [1] });
    judges(true, 'Only fixed text gets there.');
    const first = await look({ topics: ['packages', 'code'], explain: true, startWork: 'all' });
    // A known vulnerability is never one, and a possible password only when the person says so.
    expect(first.findings.map((f) => [f.topic, f.file, f.falseAlarm, f.alarmReason])).toEqual([
      ['packages', 'package-lock.json', false, null],
      ['code', 'cart.js', true, 'Only fixed text gets there.'],
      ['code', 'old.js', false, 'It does not look like a real password or key.'],
    ]);
    expect(first).toMatchObject({
      counts: { urgent: 0, important: 2, minor: 0 },
      falseAlarms: 1,
      steps: [{ found: 1 }, { found: 1 }, {}],
    });
    await expect.poll(() => h.t.db.select().from(tickets).all().length).toBe(2);
    const alarm = first.findings[1]!;
    await ok('POST', url(`/${first.id}/tasks`), { findings: [alarm.id] });
    expect((await report(first.id)).findings[1]!.task).toBeNull();

    // Without the agent it is still known, until there is one more place.
    expect((await look({ topics: ['code'] })).falseAlarms).toBe(1);
    semgrep({ lines: [3, 9] });
    expect(await look({ topics: ['code'] })).toMatchObject({ falseAlarms: 0, counts: { important: 1 } });
    // One without a reason is none.
    judges(true, null);
    expect((await look({ topics: ['code'], explain: true })).falseAlarms).toBe(0);
  });

  it('keeps to what the person said of a false alarm', async () => {
    semgrep({ lines: [3] });
    judges(true, 'Harmless.');
    const first = await look({ topics: ['code'], explain: true });
    const judge = async (one: Analysis, falseAlarm: boolean) =>
      ok<Analysis>('PATCH', url(`/${one.id}/findings/${one.findings[0]!.id}`), { falseAlarm });
    expect(alarms(await judge(first, false))).toEqual([[false, 'person', 'Harmless.']]);
    const second = await look({ topics: ['code'], explain: true });
    expect(alarms(second)).toEqual([[false, 'person', 'Harmless.']]);

    await judge(second, true);
    judges(false, null);
    const third = await look({ topics: ['code'], explain: true });
    expect(alarms(third)).toEqual([[true, 'person', 'Harmless.']]);
    // It is not one that is gone.
    semgrep();
    expect((await look({ topics: ['code'] })).closed).toBe(0);
    const both = { hidden: true, falseAlarm: true };
    const wrong = await h.api('PATCH', url(`/${third.id}/findings/${third.findings[0]!.id}`), both);
    expect(wrong.statusCode).toBe(400);
  });

  it('does not ask again about what an agent read wrongly', async () => {
    agent({ findings: [thought()], fixed: [] });
    const first = await look({ topics: ['bugs'] });
    await ok('PATCH', url(`/${first.id}/findings/${first.findings[0]!.id}`), { falseAlarm: true });
    agent({ findings: [], fixed: [] });
    expect(await look({ topics: ['bugs'] })).toMatchObject({ falseAlarms: 1, counts: { important: 0 } });
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toMatch(
      /leaves these as they are.*\n\d+\. The cart forgets/,
    );
  });

  it('asks again when an agent answers without having looked', async () => {
    agent(
      { findings: [thought({ file: `${shop.path}/cart.js` })] },
      `echo x >> "${tools}/times"; [ $(wc -l < "${tools}/times") = 1 ] && { echo '{"structured_output":{"opened":[],"findings":[],"fixed":[]}}'; exit 0; }`,
    );
    const { findings } = await look({ topics: ['bugs'] });
    expect(findings).toMatchObject([{ file: 'cart.js' }]);
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toContain('without opening a single file');

    agent({ opened: [], findings: [], fixed: [] });
    expect((await look({ topics: ['bugs'] })).steps[0]).toMatchObject({
      state: 'failed',
      error: expect.stringContaining('answered without reading the project'),
    });
  });

  it('says why a part failed, keeps the rest, and does only that part again', async () => {
    trivy({});
    scanner('semgrep', {}, 'echo "error: the rules could not be downloaded" >&2; exit 2');
    const first = await look({ topics: ['packages', 'code'] });
    expect(first.steps).toMatchObject([
      { state: 'done', found: 1 },
      { state: 'failed', error: 'The scan failed: error: the rules could not be downloaded' },
    ]);
    scanner('semgrep', { results: [], errors: [], paths: { scanned: ['cart.js'] } });
    await ok('POST', url(`/${first.id}/retry`));
    expect((await over(first.id)).steps.map((s) => s.state)).toEqual(['done', 'done']);
    // Not installed, and there is no way to get it.
    expect((await look({ topics: ['keys'] })).steps[0]).toMatchObject({
      state: 'failed',
      error: 'Gitleaks could not be installed: no network here',
    });
  });

  it('stops when the person wants it, and starts one at a time', async () => {
    agent({ findings: [], fixed: [] }, `touch "${tools}/began"; sleep 30`);
    const { id } = await begin({ topics: ['bugs', 'ideas'] });
    await expect.poll(async () => (await report(id)).steps[0]!.state).toBe('running');
    expect((await h.api('POST', url(), { topics: ['bugs'] })).json().error).toBe('analysis_running');
    const stopped = await ok<AnalysisSummary>('POST', url(`/${id}/stop`));
    expect(stopped).toMatchObject({ state: 'stopped', steps: [{ state: 'stopped' }, { state: 'stopped' }] });
    // Started again at once, it goes on once and to the end.
    agent({ findings: [thought()], fixed: [] });
    await ok('POST', url(`/${id}/retry`));
    expect(await over(id)).toMatchObject({ state: 'done', findings: [{}, {}] });
  });

  it('goes on after a restart', async () => {
    trivy({});
    const { id } = h.t.db
      .insert(analyses)
      .values({
        projectId: shop.id,
        steps: [{ topic: 'packages', state: 'running', found: 0, error: null, by: null }],
        createdAt: new Date(),
      })
      .returning()
      .get();
    await h.t.app.ready();
    const service = secondService();
    service.start();
    expect(await over(id)).toMatchObject({ state: 'done', findings: [{}] });
    service.close();
  });

  it('makes tasks of findings, each once, and again when a finished one did not help', async () => {
    agent({ findings: [thought({ level: 'urgent' })], fixed: [] });
    const first = await look({ topics: ['bugs'] });
    const [f] = first.findings;
    const made = await ok<Analysis>('POST', url(`/${first.id}/tasks`), { findings: [f!.id] });
    expect(made.findings[0]!.task!.key).toMatch(/-1$/);
    await ok('POST', url(`/${first.id}/tasks`), { findings: [f!.id] });
    const [ticket, ...more] = h.t.db.select().from(tickets).all();
    expect(more).toEqual([]);
    expect(ticket).toMatchObject({
      title: 'The cart forgets what is in it',
      status: 'backlog',
      priority: 3,
      body: expect.stringMatching(
        /^Keep it on the server\.\n\nIt is only held in memory\.\n\n`cart\.js:3`\nClaude /,
      ),
    });
    agent({ findings: [thought({ earlier: f!.id })], fixed: [] });
    const second = await look({ topics: ['bugs'] });
    expect(second.findings[0]!.task?.id).toBe(ticket!.id);
    h.t.db.update(tickets).set({ status: 'done' }).where(eq(tickets.id, ticket!.id)).run();
    agent({ findings: [thought({ earlier: second.findings[0]!.id })], fixed: [] });
    expect((await look({ topics: ['bugs'] })).findings[0]!.task).toBeNull();
  });

  const several = (count: number) =>
    agent({
      findings: Array.from({ length: count }, (_, i) =>
        thought({ level: i === 0 ? 'urgent' : 'important', problem: `Thing ${i} is wrong.`, line: i + 1 }),
      ),
      fixed: [],
    });
  /** How far the task of each finding is. */
  const states = async (id: number) =>
    (await report(id)).findings.map(({ task }) => task && (task.queued ? 'queued' : task.status));
  const runOf = (one: Analysis, finding: number) =>
    h.t.runs.latestRunForTicket(one.findings[finding]!.task!.id)!;

  it('has agents start on findings together, as many at a time as the project allows', async () => {
    await ok('PATCH', '/api/factory/settings', {
      maxParallelTicketsPerProject: 1,
      mergeWhenChecksPass: false,
    });
    several(4);
    const { id, findings } = await look({ topics: ['bugs'] });
    const ids = findings.map((f) => f.id);
    // One that has a task already keeps it.
    await ok('POST', url(`/${id}/tasks`), { findings: [ids[1]] });
    const other = await ok<{ id: string }>('POST', `/api/projects/${shop.id}/tickets`, {
      title: 'Not of the report',
      status: 'ready',
    });
    const begun = await ok<Analysis>('POST', url(`/${id}/tasks`), { findings: ids.slice(0, 3), start: true });
    expect(await states(id)).toEqual(['in_progress', 'queued', 'queued', null]);
    expect(h.t.db.select().from(tickets).all()).toHaveLength(4);

    // It is not the switch of the board: what else is ready stays there.
    await h.t.runs.stop(runOf(begun, 0).id, { source: 'user' });
    await expect.poll(async () => (await states(id))[1], { timeout: 10_000 }).toBe('in_progress');
    expect((await states(id))[2]).toBe('queued');
    expect(h.t.tickets.get(other.id).status).toBe('ready');

    await ok('POST', url(`/${id}/tasks/leave`));
    expect((await states(id)).slice(1)).toEqual(['in_progress', 'backlog', null]);
    await h.t.runs.stop(runOf(await report(id), 1).id, { source: 'user' });
    expect((await states(id))[2]).toBe('backlog');
  });

  it('does not go through the whole list when the agents fail', async () => {
    await ok('PATCH', '/api/factory/settings', { maxParallelTicketsPerProject: 1 });
    program(path.join(h.t.dir, 'dying.sh'), 'sleep 0.3; exit 1');
    h.t.config.claudeCommand = path.join(h.t.dir, 'dying.sh');
    several(4);
    const { id, findings } = await look({ topics: ['bugs'] });
    await h.api('POST', url(`/${id}/tasks`), { findings: findings.map((f) => f.id), start: true });
    await expect
      .poll(
        async () => {
          await h.t.runs.reconcile();
          return (await states(id)).includes('queued');
        },
        { timeout: 15_000 },
      )
      .toBe(false);
    expect((await report(id)).findings[0]!.task!.needsYou).toBe(true);
    // They wait on the board for another try.
    expect((await states(id)).filter((state) => state === 'ready').length).toBeGreaterThanOrEqual(2);
  });

  it('waits with the rest while no agent is signed in, and goes on after that', async () => {
    await ok('PATCH', '/api/factory/settings', { maxParallelTicketsPerProject: 1 });
    several(3);
    const { id, findings } = await look({ topics: ['bugs'] });
    const command = h.t.config.claudeCommand;
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('EMBERLINE_RUNNER_HOME', tools);
    h.t.config.claudeCommand = 'claude';
    await ok('POST', url(`/${id}/tasks`), { findings: findings.map((f) => f.id), start: true });
    expect(await states(id)).toEqual(['in_progress', 'queued', 'queued']);
    h.t.config.claudeCommand = command;
    h.t.scheduler.emit('signedIn', new Map());
    await expect.poll(async () => (await states(id))[1], { timeout: 10_000 }).toBe('in_progress');
  });

  it('starts by itself on what was chosen before, once the analysis is done', async () => {
    several(3);
    const { id } = await look({ topics: ['bugs'], startWork: 'urgent' });
    await expect.poll(() => states(id), { timeout: 10_000 }).toEqual(['in_progress', null, null]);
    expect((await view()).last).toMatchObject({ startWork: 'urgent' });
  });

  it('starts by itself when that is wanted, and tells only of what is new', async () => {
    const settings = `/api/projects/${shop.id}/analysis-settings`;
    expect(await ok('GET', settings)).toMatchObject({ scheduled: false, maxFindings: 25, nextAt: null });
    expect((await h.api('PATCH', settings, { cron: '*/5 * * * *' })).statusCode).toBe(400);
    expect((await h.api('PATCH', settings, { cron: 'often' })).statusCode).toBe(400);
    expect((await h.api('PATCH', settings, { topics: [] })).statusCode).toBe(400);
    const on = await ok<AnalysisSettingsView>('PATCH', settings, {
      scheduled: true,
      cron: '0 3 * * *',
      topics: ['bugs'],
      scope: 'full',
    });
    expect(Date.parse(on.nextAt!)).toBeGreaterThan(Date.now());
    expect((await h.api('GET', '/api/upcoming')).json()).toMatchObject([
      { kind: 'analysis', projectId: shop.id, at: on.nextAt },
    ]);

    agent({ findings: [thought({ level: 'urgent' })], fixed: [] });
    await look({ topics: ['bugs'], startWork: 'urgent' });
    await expect.poll(async () => (await view()).analyses[0]!.state).toBe('done');
    const told: string[] = [];
    const service = secondService((_, message) => told.push(message.body));
    try {
      service.tick();
      expect((await view()).analyses).toHaveLength(1);
      const due = async (days: number) => {
        const before = (await view()).analyses[0]!.id;
        service.tick(new Date(Date.now() + days * 86_400_000));
        const [latest] = (await view()).analyses;
        expect(latest!.id).toBeGreaterThan(before);
        // What the person looked for since then is not what it looks for.
        expect(latest).toMatchObject({ scheduled: true, steps: [{ topic: 'bugs' }] });
        return over(latest!.id);
      };
      // The same again is not worth a message.
      const [known] = (await report((await view()).analyses[0]!.id)).findings;
      agent({ findings: [thought({ earlier: known!.id })], fixed: [] });
      await due(1);
      expect(told).toEqual([]);
      agent({ findings: [thought({ problem: 'It is slow to stop.', line: 9 })], fixed: [] });
      scanner('gitleaks', []);
      await look({ topics: ['keys'] });
      const last = await due(2);
      expect(told).toEqual(['It found 1 new thing.']);
      expect(last.findings.find((f) => f.problem === 'It is slow to stop.')!.task).toBeNull();
      // Each time is due once.
      service.tick(new Date(Date.now() + 2 * 86_400_000));
      expect((await view()).analyses).toHaveLength(4);
    } finally {
      service.close();
    }
  });

  it('says in whose place an agent read the project, and why', async () => {
    agent({ findings: [], fixed: [] });
    await ok('POST', url(), { topics: ['bugs'] });
    const [{ id }] = (await view()).analyses as [AnalysisSummary];
    await over(id);
    expect((await report(id)).steps[0]!.passed).toBeUndefined();
    // Chosen, and gone by the time it is asked.
    const route = { agent: 'antigravity' as const, model: 'auto' as const };
    h.t.db.update(analyses).set({ route, state: 'stopped' }).where(eq(analyses.id, id)).run();
    const steps = h.t.db.select().from(analyses).where(eq(analyses.id, id)).get()!.steps;
    h.t.db
      .update(analyses)
      .set({ steps: steps.map((s) => ({ ...s, state: 'stopped' as const })) })
      .where(eq(analyses.id, id))
      .run();
    await ok('POST', url(`/${id}/retry`));
    expect((await over(id)).steps[0]).toMatchObject({
      state: 'done',
      by: expect.stringMatching(/^Claude/),
      passed: [{ name: 'AGY', why: expect.stringMatching(/not ready/) }],
    });
  });

  it('keeps to the limit of the project, which what is known already does not fill', async () => {
    const some = (...names: string[]) => names.map((name) => thought({ problem: `${name} breaks.` }));
    await ok('PATCH', `/api/projects/${shop.id}/analysis-settings`, { maxFindings: 2 });
    agent({ findings: some('One', 'Two', 'Three'), fixed: [] });
    const first = await look({ topics: ['bugs'] });
    expect(readFileSync(path.join(tools, 'asked'), 'utf8')).toContain('at most 2,');
    expect(first.steps[0]).toMatchObject({ limit: 2, found: 2 });
    const again = first.findings.map((f) => thought({ problem: f.problem, earlier: f.id }));
    agent({ findings: [...again, ...some('Four', 'Five', 'Six')], fixed: [] });
    expect((await look({ topics: ['bugs'] })).findings.map((f) => f.problem).sort()).toEqual([
      'Five breaks.',
      'Four breaks.',
      'One breaks.',
      'Two breaks.',
    ]);
    expect(
      (await h.api('PATCH', `/api/projects/${shop.id}/analysis-settings`, { maxFindings: 0 })).statusCode,
    ).toBe(400);
  });

  it('opens an issue, and none about a security hole where everyone reads it unless told to', async () => {
    const sent: { url: string; body: unknown }[] = [];
    let visible = true;
    h.t.forgeFetch.current = async (address, init) => {
      if (init?.method !== 'POST') return Response.json({ private: !visible });
      sent.push({ url: String(address), body: JSON.parse(String(init.body)) });
      return Response.json({ id: 1, number: 7, html_url: 'https://github.com/me/shop/issues/7' });
    };
    trivy({});
    agent({ findings: [thought()], fixed: [] });
    const { id, findings } = await look({ topics: ['packages', 'bugs'] });
    const issues = `/api/projects/${shop.id}/analysis-issues`;
    expect(await ok('GET', issues)).toEqual({ provider: null, public: null });
    seedForgeAccount(h.t.db, { provider: 'github', serverUrl: 'https://github.com', token: 'token-1234' });
    wgit(shop.path, 'remote', 'add', 'origin', 'https://github.com/me/shop.git');
    expect(await ok('GET', issues)).toEqual({ provider: 'GitHub', public: true });

    const open = (topic: string, body?: object) =>
      h.api('POST', url(`/${id}/findings/${findings.find((f) => f.topic === topic)!.id}/issue`), body);
    expect((await open('packages')).json()).toMatchObject({ error: 'issue_public' });
    expect(sent).toEqual([]);
    expect((await open('bugs')).statusCode).toBe(200);
    expect(sent).toMatchObject([
      {
        url: 'https://api.github.com/repos/me/shop/issues',
        body: { title: 'The cart forgets what is in it' },
      },
    ]);
    visible = false;
    const done = (await open('packages')).json<Analysis>();
    expect(done.findings.map((f) => f.issue?.number)).toEqual([7, 7]);
    // Once is enough.
    await open('packages');
    expect(sent).toHaveLength(2);
    h.t.db.update(analysisFindings).set({ issueNumber: null, issueUrl: null }).run();
    const both = await Promise.all([open('bugs'), open('bugs')]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(sent).toHaveLength(3);
  });

  it('refuses an agent that cannot read, and unknown reports', async () => {
    const res = await h.api('POST', url(), { topics: ['bugs'], route: { agent: 'aider', model: 'auto' } });
    expect(res.json().error).toBe('agent_not_ready');
    expect((await h.api('GET', url('/99'))).statusCode).toBe(404);
    expect((await h.api('POST', url(), { topics: [] })).statusCode).toBe(400);
    expect((await view()).agents.map((a) => a.agent)).toEqual(['claude']);
    expect((await view()).automatic).toMatch(/^Claude/);
  });
});

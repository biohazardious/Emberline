/**
 * Running a scanner over a project. A small script in the runner starts it and hands on only what the
 * report needs: a key that was found never leaves the runner, not even to core.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ScanTopic } from '@emberline/protocol';
import { execCommand, lastWords, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { codeFindings, type FoundThing, keyFindings, packageFindings } from './findings.js';
import { SCANNER_OF, type Scanners } from './scanners.js';

const SCAN_TIMEOUT_MS = 30 * 60_000;
/** Trivy's list of known vulnerabilities has more than a gigabyte. */
const DATA_TIMEOUT_MS = 15 * 60_000;

/**
 * node -e SCRIPT -- <what> <program> <home> <data>, in the project's folder. Prints JSON, or ends with
 * what the scanner said.
 */
const SCAN_SCRIPT = `
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const [what, program, home, data] = process.argv.slice(1);
fs.mkdirSync(home, { mode: 0o700 });
const env = { ...process.env, HOME: home, TMPDIR: home };
const run = (file, args) => spawnSync(file, args, { env, maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' });
const git = (...args) => run('/usr/bin/git', ['-c', 'safe.directory=*', '-c', 'core.fsmonitor=false', ...args]);
const scan = (args) => {
  const ran = run(program, args);
  try {
    return JSON.parse(ran.stdout);
  } catch {
    process.stderr.write((ran.stderr || (ran.error ? ran.error.message : '') || 'no reason given').slice(-4000));
    process.exit(1);
  }
};
const clip = (text, max) => String(text ?? '').slice(0, max);
const root = fs.realpathSync('.');
const relative = (file) => path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
const mine = files.status === 0 ? new Set(files.stdout.split('\\0')) : null;
let out;
if (what === 'packages') {
  const found = scan(['fs', '--scanners', 'vuln', '--format', 'json', '--quiet', '--cache-dir', data,
    '--cache-backend', 'memory', '--skip-db-update', '--skip-version-check', '--disable-telemetry',
    '--skip-dirs', '**/node_modules', '.']);
  const results = (found.Results ?? []).filter((r) => !mine || mine.has(relative(r.Target)));
  out = {
    looked: results.length,
    found: results.flatMap((r) => (r.Vulnerabilities ?? []).map((v) => ({
      file: relative(r.Target), id: clip(v.VulnerabilityID, 60), name: clip(v.PkgName, 200),
      version: clip(v.InstalledVersion, 80), fixed: clip(v.FixedVersion, 300), severity: v.Severity, title: clip(v.Title, 300),
    }))).slice(0, 5000),
  };
} else if (what === 'keys') {
  const commits = git('rev-parse', '--verify', '--quiet', 'HEAD').status === 0;
  const shared = ['--no-banner', '--log-level', 'error', '--exit-code', '0', '--report-format', 'json', '--report-path', '-'];
  const found = scan(commits ? ['git', ...shared, '--log-opts=HEAD', '.'] : ['dir', ...shared, '.']);
  const texts = new Map();
  const lineNow = (file, secret) => {
    if (!texts.has(file)) {
      let text = '';
      try {
        const real = fs.realpathSync(path.join(root, file));
        const about = fs.statSync(real);
        if (real.startsWith(root + path.sep) && about.isFile() && about.size < 8e6) text = fs.readFileSync(real, 'utf8');
      } catch {}
      texts.set(file, text);
    }
    const at = secret ? texts.get(file).indexOf(secret) : -1;
    return at < 0 ? null : texts.get(file).slice(0, at).split('\\n').length;
  };
  const keys = new Map();
  for (const f of found) {
    const secret = String(f.Secret ?? '');
    const file = relative(f.File);
    const line = lineNow(file, secret);
    const id = f.RuleID + '\\0' + secret;
    const before = keys.get(id);
    if (before) before.places.add(file);
    if (before && (before.now || line === null)) continue;
    keys.set(id, {
      rule: clip(f.RuleID, 80), file, line: line ?? (Number(f.StartLine) || null), now: line !== null,
      commit: clip(f.Commit, 10), date: clip(f.Date, 10), places: before ? before.places : new Set([file]),
      mark: createHash('sha256').update(secret).digest('hex').slice(0, 8),
    });
  }
  out = { looked: 1, found: [...keys.values()].slice(0, 1000).map((k) => ({ ...k, places: k.places.size })) };
} else {
  const found = scan(['scan', '--config', 'p/default', '--json', '--metrics', 'off', '--quiet',
    '--disable-version-check', '--jobs', '2', '.']);
  if (!found.results || (found.results.length === 0 && (found.errors ?? []).some((e) => e.level === 'error' && !e.path))) {
    process.stderr.write(clip((found.errors ?? [])[0]?.message ?? 'no reason given', 1000));
    process.exit(1);
  }
  out = {
    looked: (found.paths?.scanned ?? []).length,
    found: found.results.filter((r) => !/^generic\\.secrets\\./.test(r.check_id)).slice(0, 2000).map((r) => {
      const about = r.extra?.metadata ?? {};
      return {
        rule: clip(r.check_id, 200), file: relative(r.path), line: r.start?.line ?? null, severity: r.extra?.severity,
        confidence: about.confidence, impact: about.impact, likelihood: about.likelihood,
        cwe: [about.cwe ?? []].flat().map((c) => Number(/CWE-(\\d+)/.exec(c)?.[1])).filter(Boolean),
        message: clip(r.extra?.message, 600),
      };
    }),
  };
}
process.stdout.write(JSON.stringify(out));
`;

export interface ScanResult {
  /** There was something to look at. */
  looked: boolean;
  findings: FoundThing[];
}

export async function scanProject(
  scanners: Scanners,
  topic: ScanTopic,
  { cwd, execId, stopped }: { cwd: string; execId: string; stopped: () => boolean },
): Promise<ScanResult> {
  const id = SCANNER_OF[topic];
  const data = scanners.dataDir(id);
  return scanners.use(id, async ({ file }) => {
    const assertGoesOn = () => {
      if (stopped()) throw new Error('The scan was stopped.');
    };
    assertGoesOn();
    let noData: string | null = null;
    if (topic === 'packages') {
      // Only when there is a newer list. An older one still finds most, so a failure here waits for the scan.
      const got = await execCommand(
        runnerSystemCommand({
          file,
          args: ['fs', '--download-db-only', '--quiet', '--cache-dir', data],
          cwd: '/',
          execId,
          timeoutMs: DATA_TIMEOUT_MS,
        }),
      );
      if (got.timedOut) noData = 'it took too long';
      else if (got.exitCode !== 0) noData = lastWords(got) || 'no reason given';
    }
    assertGoesOn();
    const home = `/tmp/emberline-scan-${randomUUID()}`;
    try {
      const ran = await execCommand(
        runnerSystemCommand({
          file: RUNNER_BIN.node,
          args: ['--max-old-space-size=2048', '-e', SCAN_SCRIPT, '--', topic, file, home, data],
          cwd: path.resolve(cwd),
          execId,
          readOnly: cwd,
          timeoutMs: SCAN_TIMEOUT_MS,
        }),
      );
      if (ran.timedOut) throw new Error('The scan took too long.');
      if (ran.truncated) throw new Error('The scan found more than can be shown.');
      if (ran.exitCode !== 0) {
        if (noData) throw new Error(`The list of known vulnerabilities could not be downloaded: ${noData}`);
        throw new Error(`The scan failed: ${lastWords(ran) || 'no reason given'}`);
      }
      const { looked, found } = JSON.parse(ran.stdout) as { looked: number; found: never[] };
      const read = { packages: packageFindings, keys: keyFindings, code: codeFindings }[topic];
      return { looked: looked > 0, findings: read(found) };
    } finally {
      // From here: a scan that is stopped is killed with all it started.
      await execCommand(
        runnerSystemCommand({ file: RUNNER_BIN.rm, args: ['-rf', '--', home], cwd: '/' }),
      ).catch(() => undefined);
    }
  });
}

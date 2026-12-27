import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { SessionInfo } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import {
  endProcesses,
  listRunProcesses,
  programName,
  programsLeftOpen,
  type RunProcess,
  workedBetween,
} from './processes.js';

const p = (pid: number, ppid: number, args: string[], more: Partial<RunProcess> = {}): RunProcess => ({
  pid,
  ppid,
  start: pid,
  cpu: 0,
  io: 0,
  listens: false,
  args,
  ...more,
});
const wrapper = ['sh', '-c', 'the wrapper'];
/** OpenCode as it runs: its own server listens too. */
const agent = [
  p(10, 1, wrapper),
  p(11, 10, wrapper),
  p(12, 11, ['node', '/opt/emberline/opencode/emberline-opencode.mjs']),
  p(13, 12, ['opencode', 'run', '--standalone']),
  p(14, 13, ['/opt/ai-tools/lib/opencode.exe', 'serve', '--stdio'], { listens: true }),
  p(15, 14, ['/home/node/.cache/opencode/opencode-pty', 'daemon']),
];
const names = (list: RunProcess[]) => programsLeftOpen([...agent, ...list], 10).map(programName);

describe('programs an agent left open', () => {
  it('finds a server from the command that started it, never the agent itself', () => {
    expect(names([])).toEqual([]);
    expect(
      names([
        p(20, 15, ['bash', '-c', 'cd api && dotnet run']),
        p(21, 20, ['dotnet', 'run']),
        p(22, 21, ['/w/api/bin/Debug/net10.0/api'], { listens: true }),
      ]),
    ).toEqual(['cd api && dotnet run']);
  });

  it("comes to an end when two of the list are each other's parent", () => {
    expect(
      names([p(20, 21, ['dotnet', 'run'], { listens: true }), p(21, 20, ['bash', '-c', 'run it'])]),
    ).toHaveLength(1);
  });

  it('leaves work, MCP servers and build daemons alone', () => {
    expect(
      names([
        p(20, 15, ['dotnet', 'test']),
        p(21, 13, ['node', '/x/node_modules/@playwright/mcp', '--port', '1'], { listens: true }),
        p(22, 1, ['java', '-cp', 'x', 'org.gradle.launcher.daemon.bootstrap.GradleDaemon'], {
          listens: true,
        }),
        p(23, 15, ['docker', 'compose', 'up', '-d']),
        p(24, 15, ['docker', 'compose', 'up', '--exit-code-from', 'test']),
        p(25, 15, ['docker', 'build', '.']),
        p(26, 15, ['docker', 'run', '--rm', 'image', 'npm', 'test']),
      ]),
    ).toEqual([]);
  });

  it('knows commands that show containers or a log for ever', () => {
    expect(names([p(20, 15, ['docker', 'compose', 'up', '--build'])])).toEqual(['docker compose up --build']);
    expect(names([p(20, 15, ['docker', 'run', '-p', '80:80', 'web'])])).toHaveLength(1);
    expect(names([p(20, 15, ['docker', 'logs', '-f', 'web'])])).toHaveLength(1);
    expect(names([p(20, 15, ['tail', '-f', 'app.log'])])).toHaveLength(1);
  });

  it('takes one that outlived its command only when the agent waits for no other', () => {
    const orphan = p(30, 1, ['node', 'old.js'], { listens: true });
    expect(names([orphan])).toEqual(['node old.js']);
    expect(names([orphan, p(31, 15, ['node', 'new.js'], { listens: true })])).toEqual(['node new.js']);
  });
});

describe('work between two looks', () => {
  const at = (cpu: number, io = 0) => [...agent, p(20, 15, ['cc'], { cpu, io })];
  it('is processor time or data, not a program that waits', () => {
    expect(workedBetween(at(1), at(1.5), 60, 10)).toBe(false);
    expect(workedBetween(at(1), at(20), 60, 10)).toBe(true);
    expect(workedBetween(at(1), at(1, 50_000_000), 60, 10)).toBe(true);
    expect(workedBetween(agent, at(20), 60, 10)).toBe(true);
  });

  it('does not count the wrapper looking for changed files', () => {
    const watcher = (cpu: number) => [p(10, 1, wrapper), p(11, 10, wrapper, { cpu })];
    expect(workedBetween(watcher(0), watcher(30), 60, 10)).toBe(false);
  });
});

describe('the processes of a run', () => {
  const SERVER =
    "require('http').createServer().listen(0, () => console.log('up')); process.on('SIGTERM', () => {})";

  it('are found below its session and by its variables, and end also when they do not listen', async () => {
    // Its own: a second run of these tests on the same computer finds processes by this name too.
    const run = `run-${randomUUID()}`;
    const env = { ...process.env, EMBERLINE_RUN_ID: run, EMBERLINE_HOOK_TOKEN: 't' };
    const session = spawn('sh', ['-c', `"${process.execPath}" -e "${SERVER}"; true`], { env });
    const orphan = spawn('sh', ['-c', 'sleep 300 & echo $!'], { env });
    const orphanPid = Number(String((await once(orphan.stdout, 'data'))[0]));
    await once(session.stdout, 'data');
    const info = { pid: session.pid } as SessionInfo;
    const found = await listRunProcesses(info, run);
    expect(found.map((x) => x.pid)).toEqual(expect.arrayContaining([session.pid, orphanPid]));
    const programs = programsLeftOpen(found, session.pid!);
    expect(programs).toHaveLength(1);
    const ended = once(session, 'exit');
    await endProcesses([...programs, ...found.filter((x) => x.pid === orphanPid)]);
    await ended;
    expect(await listRunProcesses(info, run)).toEqual([]);
  }, 20_000);
});

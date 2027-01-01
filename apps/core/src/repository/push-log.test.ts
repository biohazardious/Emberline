import { describe, expect, it } from 'vitest';
import { KeyedMutex } from '../keyed-mutex.js';
import { PushLogs, PushRecord, sendingText, sentText, withoutProgress } from './push-log.js';

const CAPABILITY = `http://core:7420/api/internal/git/${'a'.repeat(43)}`;

describe('the log of a push', () => {
  it('shows no token and no one-time address, whatever git prints', () => {
    const record = new PushRecord();
    const token = 'glpat-S3CRET99';
    record.about({
      branch: 'main',
      commit: '0123456789abcdef',
      origin: 'https://forge.test/a/b.git',
      known: {
        credential: { serverUrl: 'https://forge.test', username: 'me', token },
        addresses: [`https://me:${token}@forge.test/a/b.git`],
      },
    });
    record.git({
      stdout: `To ${CAPABILITY}\n!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)\nDone\n`,
      stderr: `fatal: unable to access '${CAPABILITY}/': no\nremote: hello ${token}\nhttps://me:${token}@forge.test/a/b.git\n`,
    });
    const text = record.log.lines.map((l) => l.text).join('\n');
    expect(text).not.toContain(token);
    expect(text).not.toContain('api/internal');
    expect(text).toContain('To https://forge.test/a/b.git');
    expect(text).toContain("unable to access 'https://forge.test/a/b.git'");
    record.end(new Error(`failed at ${CAPABILITY} with ${token}`));
    expect(record.log).toMatchObject({ state: 'failed', commit: '0123456' });
    expect(record.log.reason).toBe('failed at https://forge.test/a/b.git with [redacted]');
  });

  it('keeps only the last state of what changes, and no progress as a reason', () => {
    const record = new PushRecord();
    record.live('Sent 1 KB so far');
    record.live('Sent 2 KB so far');
    const stderr = 'Writing objects:  50% (1/2)\rWriting objects: 100% (2/2), done.\nfatal: the end\n';
    record.git({ stderr });
    expect(record.log.lines).toEqual([
      { text: 'Sent 2 KB so far', git: false },
      { text: 'Writing objects: 100% (2/2), done.', git: true },
      { text: 'fatal: the end', git: true },
    ]);
    expect(withoutProgress(stderr).trim()).toBe('fatal: the end');
  });

  it('says why it failed without saying again that it did', () => {
    const record = new PushRecord();
    record.end(new Error('Push failed: forge.test stopped answering.'));
    expect(record.log.reason).toBe('forge.test stopped answering.');
  });

  it('says how far an upload is and how fast, and never that an estimate is all', () => {
    const mb = 1024 ** 2;
    expect(sentText(3 * mb, 12 * mb, 2_000)).toBe('Sent 3.0 MB of about 12.0 MB (25%), 1.5 MB/s');
    expect(sentText(13 * mb, 12 * mb, 1_000)).toBe('Sent 13.0 MB of about 13.0 MB (99%), 13.0 MB/s');
    expect(sentText(mb / 2, null, 1_000)).toBe('Sent 0.50 MB, 0.50 MB/s');
    expect(sendingText(12 * mb, 40_400)).toBe('Sending about 12.0 MB, 40 s so far');
  });

  it('runs one push of a project at a time', async () => {
    const logs = new PushLogs();
    let end = () => {};
    const first = logs.run('p', () => new Promise<void>((resolve) => (end = resolve)));
    await expect(logs.run('p', async () => 1)).rejects.toMatchObject({ code: 'push_running' });
    expect(logs.of('p')?.state).toBe('running');
    end();
    await first;
    expect(logs.of('p')?.state).toBe('done');
  });
});

describe('waiting for what else works in a project', () => {
  it('gives up in time, and never lets the next one in beside the one still running', async () => {
    const mutex = new KeyedMutex();
    let end = () => {};
    const order: string[] = [];
    const first = mutex.run('p', () => new Promise<void>((resolve) => (end = resolve)));
    const impatient = mutex.run('p', async () => void order.push('impatient'), {
      ms: 10,
      error: () => new Error('busy'),
    });
    await expect(impatient).rejects.toThrow('busy');
    expect(mutex.isLocked('p')).toBe(true);
    const next = mutex.run('p', async () => void order.push('next'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual([]);
    end();
    await Promise.all([first, next]);
    expect(order).toEqual(['next']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mutex.isLocked('p')).toBe(false);
  });
});

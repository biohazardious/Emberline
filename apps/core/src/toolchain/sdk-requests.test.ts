import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { conflict } from '../errors.js';
import { rmTemp } from '../test-rm.js';
import { SdkRequests } from './sdk-requests.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'sdk-requests-'));
});
afterEach(() => rmTemp(root));

const folder = (project: string) => path.join(root, '.homes', project, '.emberline-sdk');
const ask = (project: string, id: string) => {
  mkdirSync(folder(project), { recursive: true });
  writeFileSync(path.join(folder(project), `${id}.ask`), '');
};
const answer = (project: string, id: string) => {
  const file = path.join(folder(project), `${id}.done`);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

function requests(exitCode = 0) {
  const installed = new Set<string>();
  const executeSdkAction = vi.fn(async (id: string) => {
    if (exitCode === 0) installed.add(id);
    return { terminal: { id: 's1' } };
  });
  const toolchain = {
    executeSdkAction,
    getSdkStatuses: async () => [...installed].map((id) => ({ id, installed: true, installing: false })),
  };
  const ptyd = {
    status: 'connected',
    get: () => ({ list: async () => ({ sessions: [{ id: 's1', status: 'exited', exitCode }] }) }),
  };
  return { sdk: new SdkRequests(toolchain as never, ptyd as never, root, 1), executeSdkAction };
}

describe('an SDK a project asks for', () => {
  it('is installed once, and everyone who waits for it is told', async () => {
    ask('a', 'java');
    ask('b', 'java');
    const { sdk, executeSdkAction } = requests();
    await sdk.look();
    expect(executeSdkAction).toHaveBeenCalledExactlyOnceWith('java', { action: 'install' });
    expect([answer('a', 'java'), answer('b', 'java')]).toEqual([
      '0\nInstalled java.\n',
      '0\nInstalled java.\n',
    ]);
    expect(existsSync(path.join(folder('a'), 'java.ask'))).toBe(false);
    ask('a', 'java');
    await sdk.look();
    expect(executeSdkAction).toHaveBeenCalledOnce();
    expect(answer('a', 'java')).toBe('0\njava is there.\n');
  });

  it('says that an install failed, and waits while another one runs', async () => {
    ask('a', 'dotnet');
    const { sdk, executeSdkAction } = requests(1);
    executeSdkAction.mockRejectedValueOnce(conflict('another install is running'));
    await sdk.look();
    expect(answer('a', 'dotnet')).toBeNull();
    await sdk.look();
    expect(answer('a', 'dotnet')).toMatch(/^1\nInstalling dotnet failed/);
  });

  it('is only one Emberline knows, and no link is followed', async () => {
    ask('a', 'custom-evil');
    ask('a', '..');
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'java.ask'), '');
    mkdirSync(path.join(root, '.homes/b'), { recursive: true });
    symlinkSync(elsewhere, folder('b'));
    const { sdk, executeSdkAction } = requests();
    await sdk.look();
    expect(executeSdkAction).not.toHaveBeenCalled();
  });
});

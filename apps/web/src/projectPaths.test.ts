import { describe, expect, it } from 'vitest';
import {
  projectIdFromPath,
  resolveActiveProject,
  resolveActiveProjectId,
  switchProjectPath,
  movedPath,
} from './projectPaths';

describe('switchProjectPath', () => {
  it('keeps the page for every per-project route', () => {
    for (const page of ['board', 'roadmap', 'code', 'outputs', 'browser', 'settings']) {
      expect(switchProjectPath(`/projects/a1/${page}`, 'b2')).toBe(`/projects/b2/${page}`);
    }
    expect(switchProjectPath('/projects/a1/board/', 'b2')).toBe('/projects/b2/board/');
    expect(switchProjectPath('/projects/a1', 'b2')).toBe('/projects/b2');
  });
  it('drops the query and the hash', () => {
    expect(switchProjectPath('/projects/a1/outputs?run=r1', 'b2')).toBe('/projects/b2/outputs');
    expect(switchProjectPath('/projects/a1/settings?edit=worktree#x', 'b2')).toBe('/projects/b2/settings');
  });
  it('leaves the root and non-project paths alone', () => {
    for (const path of [
      '/',
      '/inbox',
      '/fleet',
      '/docker',
      '/settings',
      '/runs/r1',
      '/terminals/t1',
      '/projects',
      '/projects/',
    ]) {
      expect(switchProjectPath(path, 'b2')).toBeNull();
    }
  });
});

describe('projectIdFromPath', () => {
  it('reads the id of any per-project path', () => {
    expect(projectIdFromPath('/projects/a1/outputs')).toBe('a1');
    expect(projectIdFromPath('/projects/a1/settings?edit=worktree')).toBe('a1');
    expect(projectIdFromPath('/projects/a1')).toBe('a1');
    expect(projectIdFromPath('/inbox')).toBeNull();
    expect(projectIdFromPath('/runs/r1/review')).toBeNull();
  });
});

describe('resolveActiveProjectId', () => {
  const ids = ['p1', 'p2', 'p3'];
  it('prefers the URL, then the stored id, then the server, then the first project', () => {
    expect(resolveActiveProjectId(ids, { fromUrl: 'p3', stored: 'p2', server: 'p1' })).toBe('p3');
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: 'p2', server: 'p1' })).toBe('p2');
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: 'gone', server: 'p3' })).toBe('p3');
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: 'gone', server: 'gone-too' })).toBe('p1');
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: null, server: null })).toBe('p1');
  });
  it('waits for the server when nothing local is usable', () => {
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: 'gone', server: undefined })).toBeUndefined();
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: null, server: undefined })).toBeUndefined();
    expect(resolveActiveProjectId(ids, { fromUrl: null, stored: 'p2', server: undefined })).toBe('p2');
  });
  it('unknown URL project is ignored (Review Focus 1)', () => {
    expect(resolveActiveProjectId(ids, { fromUrl: 'deleted', stored: 'p2', server: 'p1' })).toBe('p2');
    expect(
      resolveActiveProjectId(ids, { fromUrl: 'deleted', stored: 'gone', server: undefined }),
    ).toBeUndefined();
  });
  it('null without projects', () => {
    expect(resolveActiveProjectId([], { fromUrl: 'p1', stored: 'p1', server: 'p1' })).toBeNull();
  });
});

describe('resolveActiveProject', () => {
  const ids = ['p1', 'p2'];
  it('a failed server read falls back to the first project without storing it', () => {
    expect(
      resolveActiveProject(ids, { fromUrl: null, stored: null, server: undefined, serverFailed: true }),
    ).toEqual({ id: 'p1', remember: false });
  });
  it('the URL wins at once and is stored', () => {
    expect(
      resolveActiveProject(ids, { fromUrl: 'p2', stored: 'p1', server: undefined, serverFailed: false }),
    ).toEqual({ id: 'p2', remember: true });
  });
  it('waits for the server', () => {
    expect(
      resolveActiveProject(ids, { fromUrl: null, stored: 'gone', server: undefined, serverFailed: false }),
    ).toEqual({ id: undefined, remember: true });
  });
});

describe('movedPath', () => {
  it.each([
    ['/inbox', '', '/'],
    ['/fleet', '', '/running'],
    ['/', '?view=watch', '/running'],
    ['/docker', '', '/settings?tab=docker'],
    ['/', 'section=runs', '/'],
    ['/', 'section=project', '/'],
    ['/', 'section=system', '/settings?tab=quota'],
    ['/', 'section=roadmap', '/projects/p1/tasks?view=plan'],
    ['/', 'section=automation', '/projects/p1/settings'],
    ['/projects/a%20b', '', '/projects/a%20b/tasks'],
    ['/projects/p2/board', 'ticket=t1', '/projects/p2/tasks?ticket=t1'],
    ['/projects/p2/roadmap', '', '/projects/p2/tasks?view=plan'],
    ['/projects/p2/outputs', 'run=r1', '/projects/p2/code?run=r1&view=builds'],
    ['/runs/r1/review', '', '/runs/r1?view=changes'],
    ['/projects/p2/browser', '', '/projects/p2/code?view=browser'],
  ])('%s?%s is now %s', (path, search, now) => {
    expect(movedPath(path, search, 'p1')).toBe(now);
  });

  it.each([
    '/',
    '/projects',
    '/settings',
    '/projects/p1/tasks',
    '/projects/p1/code',
    '/projects/p1/git',
    '/projects/p1/settings',
    '/runs/r1',
    '/terminals/t1',
    '/projects/p1/constructor',
  ])('%s stays', (path) => {
    expect(movedPath(path, 'tab=git&view=plan', 'p1')).toBeNull();
  });

  it('leads nowhere twice: every new address stays', () => {
    for (const path of [
      '/inbox',
      '/fleet',
      '/docker',
      '/projects/p1',
      '/projects/p1/board',
      '/projects/p1/outputs',
    ]) {
      const [to, query = ''] = movedPath(path, '', 'p1')!.split('?');
      expect(movedPath(to!, query, 'p1')).toBeNull();
    }
  });

  it('sends a section of the old Overview Home when there is no project', () => {
    expect(movedPath('/', 'section=roadmap', null)).toBe('/');
  });
});

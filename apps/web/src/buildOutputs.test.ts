import type { ProjectBuildOutput } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import {
  clampQuotaGb,
  filterOutputs,
  formatBytes,
  needsChmod,
  outputKind,
  outputPath,
  outputSystem,
  usageFraction,
  usageText,
} from './buildOutputs';

const out = (overrides: Partial<ProjectBuildOutput> = {}): ProjectBuildOutput => ({
  id: 'o1',
  name: 'app-release.apk',
  platform: null,
  sizeBytes: 1000,
  archivedAt: '2026-10-17T10:00:00.000Z',
  sourceMtime: '2026-10-17T09:00:00.000Z',
  pinned: false,
  runId: 'run-1',
  runExists: true,
  ticketId: 't1',
  ticketKey: 'EMB-7',
  ticketTitle: 'Ship the thing',
  persona: null,
  agent: 'claude',
  hostPath: '/srv/x/app-release.apk',
  containerPath: '/workspaces/x/app-release.apk',
  ...overrides,
});

describe('outputKind', () => {
  it.each([
    ['app.apk', 'Android app'],
    ['App.AAB', 'Android app'],
    ['setup.exe', 'Installer'],
    ['x.msi', 'Installer'],
    ['x.dmg', 'Installer'],
    ['x.deb', 'Installer'],
    ['x.AppImage', 'Installer'],
    ['x.ipa', 'Installer'],
    ['fw.hex', 'Firmware'],
    ['fw.UF2', 'Firmware'],
    ['fw.elf', 'Firmware'],
    ['fw.bin', 'Firmware'],
    ['readme', 'Other'],
    ['thing.zip', 'Other'],
  ])('%s is %s', (name, group) => {
    expect(outputKind({ name, platform: null })).toBe(group);
  });
  it.each([
    ['server', 'linux/amd64', 'Program', 'Linux x64', true],
    ['server.exe', 'windows/arm64', 'Program', 'Windows ARM64', false],
    ['App-Setup-1.2.exe', 'windows/386', 'Installer', 'Windows x86', false],
    ['tool', 'macos/universal', 'Program', 'macOS Intel + ARM64', true],
    ['tool', 'linux', 'Program', 'Linux', true],
    ['blink', 'firmware', 'Firmware', null, false],
    ['app.zip', null, 'Other', null, false],
  ])('%s for %s is %s, %s', (name, platform, kind, system, chmod) => {
    expect(outputKind({ name, platform })).toBe(kind);
    expect(outputSystem(platform)).toBe(system);
    expect(needsChmod({ name, platform })).toBe(chmod);
  });
});

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(1.2 * 1024 ** 3)).toBe('1.2 GB');
    expect(formatBytes(1023.96 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1023 * 1024)).toBe('1023.0 KB');
  });
});

describe('usageText / usageFraction', () => {
  it('reads like "1.2 GB of 5 GB"', () => {
    expect(usageText(1.2 * 1024 ** 3, 5 * 1024 ** 3)).toBe('1.2 GB of 5 GB');
    expect(usageText(0, 0.5 * 1024 ** 3)).toBe('0 B of 512 MB');
  });
  it('clamps the bar to 0..1 and survives a zero quota', () => {
    expect(usageFraction(50, 100)).toBe(0.5);
    expect(usageFraction(500, 100)).toBe(1);
    expect(usageFraction(5, 0)).toBe(0);
  });
});

describe('filterOutputs', () => {
  const list = [
    out(),
    out({ id: 'o2', name: 'setup.exe', runId: 'run-2', ticketKey: 'EMB-9', ticketTitle: 'Installer' }),
    out({ id: 'o3', name: 'fw.hex', runId: 'run-2', ticketId: null, ticketKey: null, ticketTitle: null }),
  ];
  it('keeps everything with no filter', () => {
    expect(filterOutputs(list, { query: '', runIds: null })).toHaveLength(3);
  });
  it('filters by kind', () => {
    expect(filterOutputs(list, { query: 'firmware', runIds: null }).map((o) => o.id)).toEqual(['o3']);
  });
  it('searches name, ticket key and title case-insensitively', () => {
    expect(filterOutputs(list, { query: 'SETUP', runIds: null }).map((o) => o.id)).toEqual(['o2']);
    expect(filterOutputs(list, { query: 'emb-7', runIds: null }).map((o) => o.id)).toEqual(['o1']);
    expect(filterOutputs(list, { query: 'Installer', runIds: null }).map((o) => o.id)).toEqual(['o2']);
  });
  it('finds a program by the system it runs on', () => {
    const server = out({ id: 'o4', name: 'server', platform: 'linux/amd64', ticketTitle: null });
    expect(filterOutputs([...list, server], { query: 'linux', runIds: null }).map((o) => o.id)).toEqual([
      'o4',
    ]);
  });
  it('filters by run, matching every run of its handoff chain', () => {
    expect(filterOutputs(list, { query: '', runIds: ['run-2'] }).map((o) => o.id)).toEqual(['o2', 'o3']);
    expect(filterOutputs(list, { query: '', runIds: ['run-3', 'run-1'] }).map((o) => o.id)).toEqual(['o1']);
    expect(filterOutputs(list, { query: '', runIds: [] })).toEqual([]);
  });
});

describe('clampQuotaGb', () => {
  it('clamps to 0.5-1000 and falls back to the default', () => {
    expect(clampQuotaGb('0.1')).toBe(0.5);
    expect(clampQuotaGb('2000')).toBe(1000);
    expect(clampQuotaGb('7.5')).toBe(7.5);
    expect(clampQuotaGb('7.3')).toBe(7.3);
    expect(clampQuotaGb('')).toBe(5);
    expect(clampQuotaGb('abc')).toBe(5);
  });
});

describe('outputPath', () => {
  it('prefers the host path and falls back to the container path', () => {
    expect(outputPath(out())).toEqual({ path: '/srv/x/app-release.apk', where: 'host' });
    expect(outputPath(out({ hostPath: null }))).toEqual({
      path: '/workspaces/x/app-release.apk',
      where: 'container',
    });
  });
});

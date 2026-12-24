import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareVersions, currentVersion, newest, TOOLS, updateTool, type Tool } from './tools.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('tool versions', () => {
  it('orders versions by number, and a build after its +', () => {
    expect(compareVersions('29.10.2', '29.9.9')).toBeGreaterThan(0);
    expect(compareVersions('21.0.13.1+2', '21.0.13+9')).toBeGreaterThan(0);
    expect(compareVersions('21.0.13+10', '21.0.13+9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.2')).toBe(0);
    expect(newest('v1.9.0\nv1.10.0\nv2.0.0-rc1\n', /^v(\d+\.\d+\.\d+)$/gm)).toBe('1.10.0');
    expect(() => newest('nothing', /v(\d+)/g)).toThrow(/no version/);
  });

  it('finds every version, and one checksum of its own for every download, in the checked-in files', () => {
    const places = new Set<string>();
    let downloads = 0;
    for (const tool of TOOLS) {
      const version = currentVersion(ROOT, tool);
      expect(version, tool.name).toMatch(/\d/);
      const content = readFileSync(path.join(ROOT, tool.file), 'utf8');
      for (const { sha, url } of tool.downloads?.(version) ?? []) {
        const match = sha.exec(content);
        expect(match, url).not.toBeNull();
        places.add(`${tool.file}:${match!.index + match![0].length}`);
        downloads++;
      }
    }
    expect(places.size).toBe(downloads);
  });
});

describe('an update', () => {
  let root: string;
  const FILE = `TOOL_VERSION="1.0.0"\nTOOL_SHA256="${'a'.repeat(64)}"\n`;
  // sha256 of "hello"
  const HELLO = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
  const tool: Tool = {
    name: 'tool',
    file: 'pins',
    version: /^(TOOL_VERSION=")([^"]+)/m,
    latest: async () => '1.1.0',
    downloads: (v) => [
      { url: `https://x/${v}`, sha: /^(TOOL_SHA256=")[0-9a-f]{64}/m, proof: 'https://x/sums' },
    ],
  };
  const serve = (sums: string) =>
    vi.stubGlobal('fetch', async (url: string) => new Response(url.endsWith('sums') ? sums : 'hello'));
  const pins = () => readFileSync(path.join(root, 'pins'), 'utf8');

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'emberline-tools-'));
    writeFileSync(path.join(root, 'pins'), FILE);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(root, { recursive: true, force: true });
  });

  it('writes the version together with the checksum of the download', async () => {
    serve(`${HELLO}  tool\n`);
    await updateTool(root, tool, '1.1.0');
    expect(pins()).toBe(`TOOL_VERSION="1.1.0"\nTOOL_SHA256="${HELLO}"\n`);
  });

  it('writes nothing when the publisher names another checksum', async () => {
    serve(`${'b'.repeat(64)}  tool\n`);
    await expect(updateTool(root, tool, '1.1.0')).rejects.toThrow(/does not name the sha256/);
    expect(pins()).toBe(FILE);
  });
});

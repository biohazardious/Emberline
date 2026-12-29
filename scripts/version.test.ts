import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setVersion, versionProblems } from './version.ts';

let root: string;
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const manifest = (version: string) => JSON.stringify({ name: 'x', version }, null, 2);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'emberline-version-'));
  write('package.json', manifest('1.2.3'));
  write('apps/core/package.json', manifest('1.2.3'));
  write('packages/protocol/package.json', manifest('1.2.3'));
  write('SECURITY.md', 'IMAGE=ghcr.io/o/emberline-core:1.2.3\nci.yml@refs/tags/v1.2.3`\n@refs/tags/v`\n');
  write('deploy/helm/emberline/Chart.yaml', "apiVersion: v2\nversion: 1.2.3\nappVersion: '1.2.3'\n");
  write(
    'CHANGELOG.md',
    '# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-01-01\n\n[Unreleased]: https://x/compare/v1.2.3...HEAD\n[1.2.3]: https://x\n',
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the version check', () => {
  it('passes when every place agrees, with and without the tag', () => {
    expect(versionProblems(root)).toEqual([]);
    expect(versionProblems(root, 'v1.2.3')).toEqual([]);
  });

  it.each([
    ['apps/core/package.json', manifest('1.2.2')],
    ['SECURITY.md', 'emberline-core:1.2.2'],
    ['deploy/helm/emberline/Chart.yaml', "version: 1.2.3\nappVersion: '1.2.2'\n"],
    ['deploy/helm/emberline/Chart.yaml', 'version: 1.2.3\n'],
    ['CHANGELOG.md', '## [1.2.2] - 2026-01-01\n[Unreleased]: https://x/compare/v1.2.3...HEAD\n[1.2.3]: x\n'],
    ['CHANGELOG.md', '## [1.2.3] - 2026-01-01\n[Unreleased]: https://x/compare/v1.2.2...HEAD\n[1.2.3]: x\n'],
  ])('names a place that was left behind: %s', (file, text) => {
    write(file, text);
    expect(versionProblems(root)).toHaveLength(1);
    expect(versionProblems(root)[0]).toContain(file);
  });

  it('refuses a tag for another version', () => {
    expect(versionProblems(root, 'v1.3.0')).toEqual(['The tag says 1.3.0, package.json says 1.2.3']);
  });

  it('writes a new number everywhere and leaves only the changelog to write', () => {
    setVersion(root, '1.3.0');
    expect(readFileSync(path.join(root, 'SECURITY.md'), 'utf8')).toContain('emberline-core:1.3.0');
    expect(readFileSync(path.join(root, 'deploy/helm/emberline/Chart.yaml'), 'utf8')).toBe(
      "apiVersion: v2\nversion: 1.3.0\nappVersion: '1.3.0'\n",
    );
    expect(versionProblems(root).every((p) => p.includes('CHANGELOG.md'))).toBe(true);
    expect(() => setVersion(root, 'next')).toThrow('not a version');
  });
});

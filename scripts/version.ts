/**
 * The release number lives in the root package.json. `check` fails when any other place says
 * something else (or when the pushed tag does), and `set` writes a new one everywhere.
 *
 *   node scripts/version.ts check [v1.2.3]
 *   node scripts/version.ts set 1.2.3
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = /^\d+\.\d+\.\d+$/;
/** Where SECURITY.md names the release in its commands. */
const SECURITY_VERSIONS = /(emberline-core:|refs\/tags\/v)(\d+\.\d+\.\d+)/g;
/** The Helm chart's own version and the images' (the core and runner tag it installs). */
const CHART = 'deploy/helm/emberline/Chart.yaml';
const CHART_VERSIONS = /^((?:version|appVersion): '?)(\d+\.\d+\.\d+)('?)$/gm;
const MANIFEST_VERSION = /^(\s*"version":\s*")([^"]*)(")/m;

/** Every workspace package's manifest, relative to the root. */
function manifests(root: string): string[] {
  return ['apps', 'packages'].flatMap((group) =>
    readdirSync(path.join(root, group), { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(path.join(root, group, d.name, 'package.json')))
      .map((d) => `${group}/${d.name}/package.json`),
  );
}

const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');
const versionIn = (root: string, file: string) => MANIFEST_VERSION.exec(read(root, file))?.[2] ?? '(none)';

/** What disagrees with the root package.json, one sentence each. */
export function versionProblems(root: string, tag?: string): string[] {
  const version = versionIn(root, 'package.json');
  const problems: string[] = [];
  const expect = (where: string, found: string) => {
    if (found !== version) problems.push(`${where} says ${found}, package.json says ${version}`);
  };
  for (const file of manifests(root)) expect(file, versionIn(root, file));
  for (const [, , found] of read(root, 'SECURITY.md').matchAll(SECURITY_VERSIONS))
    expect('SECURITY.md', found!);
  const chart = [...read(root, CHART).matchAll(CHART_VERSIONS)];
  if (chart.length !== 2) problems.push(`${CHART} does not name a version and an appVersion`);
  for (const [, , found] of chart) expect(CHART, found!);

  const changelog = read(root, 'CHANGELOG.md');
  expect('The newest release in CHANGELOG.md', /^## \[(\d[^\]]*)\]/m.exec(changelog)?.[1] ?? '(none)');
  expect(
    'The Unreleased link in CHANGELOG.md',
    /^\[Unreleased\]: .*\/compare\/v(.+)\.\.\.HEAD$/m.exec(changelog)?.[1] ?? '(none)',
  );
  if (!changelog.includes(`\n[${version}]: `)) problems.push(`CHANGELOG.md has no link for ${version}`);
  if (tag !== undefined) expect('The tag', tag.replace(/^v/, ''));
  return problems;
}

/** Writes the new number everywhere but the changelog, whose section a person writes. */
export function setVersion(root: string, version: string): void {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a version like 1.2.3`);
  const edit = (file: string, change: (text: string) => string) =>
    writeFileSync(path.join(root, file), change(read(root, file)));
  for (const file of ['package.json', ...manifests(root)])
    edit(file, (s) => s.replace(MANIFEST_VERSION, `$1${version}$3`));
  edit('SECURITY.md', (s) => s.replace(SECURITY_VERSIONS, `$1${version}`));
  edit(CHART, (s) => s.replace(CHART_VERSIONS, `$1${version}$3`));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(import.meta.dirname, '..');
  const [command, value] = process.argv.slice(2);
  if (command === 'set' && value) {
    setVersion(root, value);
  } else if (command !== 'check') {
    console.error('Usage: node scripts/version.ts check [tag] | set <version>');
    process.exit(2);
  }
  const problems = versionProblems(root, command === 'check' ? value : undefined);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log(`Every place says ${versionIn(root, 'package.json')}.`);
}

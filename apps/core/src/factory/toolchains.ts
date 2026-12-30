/**
 * What the build gate runs for JVM, .NET and Python projects, and how it recognizes them. Everything
 * is read from the agent-writable workspace through verified, capped descriptors (readWorktreeBytes)
 * and directory listings that never follow a link.
 */
import type { Dirent } from 'node:fs';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { readWorktreeBytes } from '../runs/git.js';

/** A build file larger than this is not read. */
const BUILD_FILE_MAX = 256 * 1024;
/** Folders that never hold a project's own sources. */
const SKIPPED_DIRS = new Set(['node_modules', 'bin', 'obj', 'build', 'dist', 'target', 'out']);
/** At most this many folders are looked at for a solution or project file. */
const MAX_DIRS = 200;
/** At most this many projects without a solution are built one after the other. */
const MAX_DOTNET_PROJECTS = 10;

/** `arg` for a POSIX shell, quoted only when it needs it. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

const readText = async (dir: string, rel: string): Promise<string> =>
  (await readWorktreeBytes(dir, rel, BUILD_FILE_MAX).catch(() => null))?.toString('utf8') ?? '';

const list = (dir: string): Promise<Dirent[]> => readdir(dir, { withFileTypes: true }).catch(() => []);

const subfolders = (entries: readonly Dirent[]): string[] =>
  entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED_DIRS.has(e.name))
    .map((e) => e.name)
    .sort();

/** Android's Gradle plugin, by its id or by the name version catalogs and `apply plugin` use. */
const ANDROID_PLUGIN = /com\.android\.|\bandroid\.(?:application|library)\b/;

/**
 * Whether the Gradle project in `dir` builds an Android app or library: its build files, or those of
 * its modules one folder down, name the Android plugin. Any other one is a plain JVM project.
 */
export async function isAndroidGradle(dir: string): Promise<boolean> {
  const own = [
    'build.gradle',
    'build.gradle.kts',
    'settings.gradle',
    'settings.gradle.kts',
    'gradle/libs.versions.toml',
  ];
  const modules = subfolders(await list(dir)).slice(0, MAX_DIRS);
  const files = [...own, ...modules.flatMap((m) => [`${m}/build.gradle`, `${m}/build.gradle.kts`])];
  for (const rel of files) if (ANDROID_PLUGIN.test(await readText(dir, rel))) return true;
  return false;
}

const isSolution = (name: string) => /\.slnx?$/i.test(name);
const isProject = (name: string) => /\.(?:cs|fs|vb)proj$/i.test(name);

/**
 * What `dotnet` builds in the workspace, as paths from its root: the solution nearest the root (two
 * folders down at most; `.slnx` before `.sln`, then by name), else every project file found. Empty
 * when there is neither.
 */
export async function dotnetTargets(workspacePath: string): Promise<string[]> {
  const projects: string[] = [];
  let level = [''];
  let seen = 0;
  for (let depth = 0; depth <= 2 && level.length > 0; depth++) {
    const solutions: string[] = [];
    const next: string[] = [];
    for (const dir of level) {
      if (++seen > MAX_DIRS) break;
      const entries = await list(path.join(workspacePath, dir));
      const files = entries.filter((e) => e.isFile()).map((e) => path.posix.join(dir, e.name));
      solutions.push(...files.filter(isSolution));
      projects.push(...files.filter(isProject));
      next.push(...subfolders(entries).map((name) => path.posix.join(dir, name)));
    }
    const rank = (f: string) => (/\.slnx$/i.test(f) ? 0 : 1);
    solutions.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (solutions[0]) return [solutions[0]];
    level = next;
  }
  return projects.sort((a, b) => a.localeCompare(b)).slice(0, MAX_DOTNET_PROJECTS);
}

/**
 * Builds the target, then runs its tests (`dotnet test` alone would pass a solution without tests
 * unbuilt). `EnableWindowsTargeting` lets WPF and Windows Forms projects compile on Linux.
 */
export const dotnetCommand = (target: string): string =>
  `dotnet build ${shellQuote(target)} -p:EnableWindowsTargeting=true && dotnet test ${shellQuote(target)} --no-build`;

/** Maven through the project's wrapper when it has one. */
export const mavenCommand = (workspacePath: string): string =>
  `${existsSync(path.join(workspacePath, 'mvnw')) ? 'bash ./mvnw' : 'mvn'} -B -ntp verify`;

/** The interpreter of the project's own virtual environment. */
const VENV_PYTHON = '.venv/bin/python';
const REQUIREMENTS = [
  'requirements.txt',
  'requirements-dev.txt',
  'requirements-test.txt',
  'dev-requirements.txt',
];

/** Compiles every Python file, leaving out installed packages. */
export const PYTHON_COMPILE = "python3 -m compileall -q -x '(^|/)([.]venv|venv|node_modules)/' .";

export interface PythonCommands {
  /** Makes `.venv` and installs what the project names. Python's own packages can't be changed on the runner. */
  setup: string;
  test: string;
}

/**
 * How to install and test the Python project at the workspace's root; null when it has no manifest or
 * no tests. Packages go into `.venv`, which Python itself keeps out of git.
 */
export async function pythonCommands(workspacePath: string): Promise<PythonCommands | null> {
  const has = (rel: string) => existsSync(path.join(workspacePath, rel));
  const requirements = REQUIREMENTS.filter(has);
  const pyproject = has('pyproject.toml') ? await readText(workspacePath, 'pyproject.toml') : '';
  const installable = has('setup.py') || /^[ \t]*\[(?:project|build-system)\]/m.test(pyproject);
  if (requirements.length === 0 && !installable && !has('pytest.ini')) return null;

  const names = (await list(workspacePath)).filter((e) => e.isFile()).map((e) => e.name);
  const declared = `${pyproject}\n${(await Promise.all(requirements.map((r) => readText(workspacePath, r)))).join('\n')}`;
  const usesPytest = /\bpytest\b/.test(declared) || has('pytest.ini') || has('conftest.py');
  const django = has('manage.py') && !usesPytest;
  const hasTests =
    usesPytest ||
    django ||
    has('tests') ||
    has('test') ||
    names.some((n) => /^test_.*\.py$|_test\.py$/.test(n));
  if (!hasTests) return null;

  // The project's own extra or group for its test tools, by the names in common use.
  const table = (header: string): string => {
    const lines = pyproject.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === `[${header}]`);
    if (start < 0) return '';
    const length = lines.slice(start + 1).findIndex((line) => line.startsWith('['));
    return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n');
  };
  const pick = (body: string) =>
    ['test', 'tests', 'testing', 'dev'].find((n) => new RegExp(`^[ \\t]*${n}[ \\t]*=`, 'm').test(body));
  const extra = pick(table('project.optional-dependencies'));
  const group = pick(table('dependency-groups'));
  const packages = [
    ...requirements.map((r) => `-r ${r}`),
    ...(installable && requirements.length === 0 ? [`-e ${extra ? `'.[${extra}]'` : '.'}`] : []),
    ...(group && requirements.length === 0 ? [`--group ${group}`] : []),
    ...(django ? [] : ['pytest']),
  ].join(' ');
  return {
    setup: `python3 -m venv .venv && ${VENV_PYTHON} -m pip install -q ${packages}`,
    // pytest answers 5 when it finds no test: nothing failed.
    test: django ? `${VENV_PYTHON} manage.py test --noinput` : `${VENV_PYTHON} -m pytest || [ $? -eq 5 ]`,
  };
}

/** Files whose change needs a build or a test to be judged, by extension; the rest is text, data or pictures. */
const CODE_EXTENSIONS = new Set(
  (
    'js mjs cjs jsx ts mts cts tsx vue svelte astro py pyw java kt kts groovy scala clj cs fs vb razor cshtml xaml go rs ' +
    'c h cc cpp cxx hpp hh ino m mm swift dart rb php pl lua ex exs erl hs ml r jl sql sh bash ps1 tf hcl gradle ' +
    'csproj fsproj vbproj sln slnx zig nim gd proto'
  ).split(' '),
);
const CODE_FILES = new Set([
  'pom.xml',
  'dockerfile',
  'makefile',
  'chart.yaml',
  'cargo.toml',
  'go.mod',
  'package.json',
]);

/** Whether a change to this file can break the project in a way only a build or a test shows. */
export function needsCheck(file: string): boolean {
  const name = path.posix.basename(file).toLowerCase();
  if (CODE_FILES.has(name)) return true;
  // A Helm chart's templates are plain YAML by name.
  if (/(?:^|\/)templates\/.*\.(?:ya?ml|tpl)$/i.test(file)) return true;
  return CODE_EXTENSIONS.has(name.slice(name.lastIndexOf('.') + 1)) && name.includes('.');
}

/**
 * How to start the app of a workspace so that it answers on the port in `$PORT`, also from another
 * device: read from its own files, so that nobody has to look the command up. Links are not followed,
 * and large files are not read: agents write here.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { shellQuote } from '../factory/toolchains.js';
import { detectPreviewCommand } from './preview-command.js';

/** An agent writes this one for an app that Emberline cannot start by itself. */
export const START_SCRIPT = '.emberline/start.sh';

export interface AppStart {
  command: string;
  /** The SDK the runner may not have yet. */
  sdk?: 'dotnet' | 'java';
  /** Installs its packages; the setup of an approved worktree.yml takes its place. */
  install: string[];
  /** Compiles it, so that the command answers soon and a mistake in the code fails here. */
  build: string[];
  /** Its pages can also be shown without a server: **Code → Preview** offers the static build first. */
  pages: boolean;
}

const FILE_MAX = 256 * 1024;
const MAX_DIRS = 200;
const SKIPPED = new Set(['node_modules', 'bin', 'obj', 'build', 'dist', 'target', 'out', 'venv']);

const isFile = (file: string): boolean => {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
};

function read(dir: string, rel: string): string {
  const parent = path.dirname(rel);
  try {
    if (parent !== '.' && !lstatSync(path.join(dir, parent)).isDirectory()) return '';
    const info = lstatSync(path.join(dir, rel));
    return info.isFile() && info.size <= FILE_MAX ? readFileSync(path.join(dir, rel), 'utf8') : '';
  } catch {
    return '';
  }
}

/** The .NET web project nearest the root, three folders down at most; tests are none. */
function dotnetWebProject(root: string): string | null {
  let level = [''];
  let seen = 0;
  for (let depth = 0; depth <= 3 && level.length > 0; depth++) {
    const found: string[] = [];
    const next: string[] = [];
    for (const dir of level) {
      if (++seen > MAX_DIRS) break;
      let entries;
      try {
        entries = readdirSync(path.join(root, dir), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const rel = path.posix.join(dir, entry.name);
        if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name)) next.push(rel);
        else if (
          entry.isFile() &&
          /\.(?:cs|fs|vb)proj$/i.test(entry.name) &&
          !/tests?\.\w+$/i.test(entry.name) &&
          /Sdk\s*=\s*"Microsoft\.NET\.Sdk\.Web["/]/i.test(read(root, rel))
        )
          found.push(rel);
      }
    }
    if (found.length > 0) return found.sort((a, b) => a.localeCompare(b))[0]!;
    level = next.sort((a, b) => a.localeCompare(b));
  }
  return null;
}

/** Dev servers that take neither the port nor the address from the environment get them as arguments. */
function withAddress(dir: string, command: string): string {
  const script = command.split(' ').at(-1)!;
  let line = '';
  try {
    const { scripts } = JSON.parse(read(dir, 'package.json')) as { scripts?: Record<string, string> };
    line = scripts?.[script] ?? '';
  } catch {
    return command;
  }
  const last = line.split(/&&|;/).at(-1)!.trim();
  const flags = /^(?:npx )?vite(?: (?:dev|serve|preview))?(?: --.*)?$/.test(last)
    ? '--host 0.0.0.0 --port "$PORT" --strictPort'
    : /^(?:npx )?(?:astro (?:dev|preview)|ng serve)\b/.test(last)
      ? '--host 0.0.0.0 --port "$PORT"'
      : null;
  if (!flags) return command;
  // pnpm hands arguments on as they are; npm wants to be told where its own end.
  return `${command}${command.startsWith('pnpm ') ? '' : ' --'} ${flags}`;
}

/** The install a package.json needs. */
export function nodeInstall(dir: string): string[] {
  const has = (name: string) => isFile(path.join(dir, name));
  if (!has('package.json')) return [];
  if (has('pnpm-lock.yaml')) return ['pnpm install'];
  return [has('yarn.lock') ? 'yarn install' : 'npm install --no-audit --no-fund'];
}

const PYTHON = '.venv/bin/python';

function pythonStart(dir: string): AppStart | null {
  const packages = isFile(path.join(dir, 'requirements.txt'))
    ? '-r requirements.txt'
    : /^\s*\[(?:project|build-system)\]/m.test(read(dir, 'pyproject.toml'))
      ? '-e .'
      : '';
  for (const folder of ['', 'app/', 'src/'])
    for (const name of ['main', 'app', 'server', 'api']) {
      const code = read(dir, `${folder}${name}.py`);
      const app = /^(\w+)(?:\s*:[^=\n]+)?\s*=\s*(FastAPI|Flask)\(/m.exec(code);
      if (!app) continue;
      const module = `${folder.replace('/', '.')}${name}`;
      const fast = app[2] === 'FastAPI';
      return {
        command: fast
          ? `${PYTHON} -m uvicorn ${module}:${app[1]} --host 0.0.0.0 --port "$PORT"`
          : `${PYTHON} -m flask --app ${module}:${app[1]} run --host 0.0.0.0 --port "$PORT"`,
        install: [
          `python3 -m venv .venv && ${PYTHON} -m pip install -q ${[packages, fast ? 'fastapi uvicorn' : 'flask'].filter(Boolean).join(' ')}`,
        ],
        build: [],
        pages: false,
      };
    }
  return null;
}

function springStart(dir: string): AppStart | null {
  const has = (name: string) => isFile(path.join(dir, name));
  const base = { sdk: 'java' as const, install: [], pages: false };
  if (/spring-boot/.test(read(dir, 'pom.xml'))) {
    const maven = `${has('mvnw') ? 'bash ./mvnw' : 'mvn'} -B -ntp`;
    return {
      ...base,
      command: `SERVER_PORT="$PORT" ${maven} spring-boot:run`,
      build: [`${maven} -DskipTests compile`],
    };
  }
  if (
    has('gradlew') &&
    ['build.gradle', 'build.gradle.kts'].some((f) => /org\.springframework\.boot/.test(read(dir, f)))
  )
    return {
      ...base,
      command: 'SERVER_PORT="$PORT" bash ./gradlew bootRun',
      build: ['bash ./gradlew classes'],
    };
  return null;
}

const SERVER = /^(?:express|fastify|koa|hono|@hapi\/hapi|@nestjs\/core)$/;
const PAGES =
  /^(?:react|preact|vue|svelte|solid-js|next|nuxt|astro|vite|webpack|parcel|@angular\/core|@sveltejs\/kit|@remix-run\/.+|react-scripts)$/;

/** Whether a package.json's app has pages: not when it brings a web server and nothing that makes any. */
function nodePages(dir: string): boolean {
  if (['index.html', 'public/index.html', 'src/index.html'].some((f) => isFile(path.join(dir, f))))
    return true;
  try {
    const { dependencies, devDependencies } = JSON.parse(read(dir, 'package.json')) as Record<string, object>;
    const names = Object.keys({ ...dependencies, ...devDependencies });
    return !names.some((name) => SERVER.test(name)) || names.some((name) => PAGES.test(name));
  } catch {
    return true;
  }
}

/** Null when nothing in the workspace says how. */
export function detectAppStart(dir: string): AppStart | null {
  const has = (name: string) => isFile(path.join(dir, name));
  if (read(dir, START_SCRIPT))
    return {
      command: `bash ${START_SCRIPT}`,
      install: [],
      build: [],
      pages: has('package.json') && nodePages(dir),
    };
  const script = has('package.json') ? detectPreviewCommand(dir) : null;
  if (script)
    return { command: withAddress(dir, script), install: nodeInstall(dir), build: [], pages: nodePages(dir) };
  const web = dotnetWebProject(dir);
  if (web) {
    const project = shellQuote(web);
    return {
      // Without the launch profile, which would choose another address.
      command: `ASPNETCORE_ENVIRONMENT=Development ASPNETCORE_URLS="http://0.0.0.0:$PORT" dotnet run --project ${project} --no-build --no-launch-profile`,
      sdk: 'dotnet',
      install: [],
      build: [`dotnet build ${project}`],
      pages: false,
    };
  }
  const other = springStart(dir) ?? pythonStart(dir);
  if (other) return other;
  if (has('go.mod') && /^package main$/m.test(read(dir, 'main.go')))
    return { command: 'go run .', install: [], build: ['go build -o /dev/null .'], pages: false };
  if (has('index.html'))
    return {
      command: 'python3 -m http.server "$PORT" --bind 0.0.0.0',
      install: [],
      build: [],
      pages: true,
    };
  return null;
}

/** Installs the SDK when the runner does not have it. */
export const sdkStep = (sdk: NonNullable<AppStart['sdk']>): string =>
  `command -v ${sdk === 'dotnet' ? 'dotnet' : 'mvn'} >/dev/null || emberline-sdk install ${sdk}`;

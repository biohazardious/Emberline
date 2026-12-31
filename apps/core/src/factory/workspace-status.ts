/** Workspace inspection: stack detection, demo entry discovery and status summary. */
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  type DemoBuildRecord,
  type Project,
  type ProjectStatusSummary,
  type Run,
  type Ticket,
  type WorkspaceDemoTarget,
} from '@emberline/protocol';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runs, tickets } from '../db/schema.js';
import { workspaceHeadSha } from '../runs/git.js';
import { isDemoStale } from './demo-builds.js';
import { readProjectText } from './project-text.js';
import { dotnetCommand, dotnetTargets, isAndroidGradle, mavenCommand, PYTHON_COMPILE } from './toolchains.js';

const IGNORED_WALK_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  'coverage',
  'test-results',
  '.emberline',
  '.turbo',
]);

export async function collectWorkspaceFiles(
  workspacePath: string,
  maxDepth = 3,
): Promise<{ fileCount: number; topFiles: string[] }> {
  if (!existsSync(workspacePath)) {
    return { fileCount: 0, topFiles: [] };
  }
  const files: string[] = [];
  async function walk(currentDir: string, depth: number): Promise<void> {
    if (depth > maxDepth || files.length >= 250) return;
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (IGNORED_WALK_DIRS.has(entry.name)) continue;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(workspacePath, fullPath);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        files.push(relPath);
        if (files.length >= 250) return;
      }
    }
  }
  await walk(workspacePath, 0);
  files.sort((a, b) => a.localeCompare(b));
  return {
    fileCount: files.length,
    topFiles: files.slice(0, 18),
  };
}

interface WorkspaceInspection {
  hasPackageJson: boolean;
  hasBuildScript: boolean;
  detectedStack: string;
  buildCommand: string | null;
  detectedLayers: string[];
}

export async function inspectWorkspaceProject(
  workspacePath: string,
  topFiles: readonly string[] = [],
): Promise<WorkspaceInspection> {
  if (!existsSync(workspacePath)) {
    return {
      hasPackageJson: false,
      hasBuildScript: false,
      detectedStack: 'Empty Workspace',
      buildCommand: null,
      detectedLayers: [],
    };
  }

  const pkgPath = path.join(workspacePath, 'package.json');
  const hasPackageJson = existsSync(pkgPath);
  const hasPnpmWorkspace =
    existsSync(path.join(workspacePath, 'pnpm-workspace.yaml')) ||
    existsSync(path.join(workspacePath, 'turbo.json'));
  const hasPnpmLock = existsSync(path.join(workspacePath, 'pnpm-lock.yaml'));
  const hasYarnLock = existsSync(path.join(workspacePath, 'yarn.lock'));
  const pkgManager = hasPnpmLock || hasPnpmWorkspace ? 'pnpm' : hasYarnLock ? 'yarn' : 'npm';

  const hasPyproject =
    existsSync(path.join(workspacePath, 'pyproject.toml')) ||
    existsSync(path.join(workspacePath, 'requirements.txt')) ||
    existsSync(path.join(workspacePath, 'setup.py'));
  const hasGoMod = existsSync(path.join(workspacePath, 'go.mod'));
  const hasCargo =
    existsSync(path.join(workspacePath, 'Cargo.toml')) ||
    existsSync(path.join(workspacePath, 'src-tauri', 'Cargo.toml'));
  const hasPlatformIo = existsSync(path.join(workspacePath, 'platformio.ini'));
  const hasFlutter = existsSync(path.join(workspacePath, 'pubspec.yaml'));
  const hasGradlew = existsSync(path.join(workspacePath, 'gradlew'));
  const hasAndroid =
    existsSync(path.join(workspacePath, 'android', 'gradlew')) ||
    (hasGradlew && (await isAndroidGradle(workspacePath)));
  const hasMaven = existsSync(path.join(workspacePath, 'pom.xml'));
  const hasJvm = hasMaven || (hasGradlew && !hasAndroid);
  const dotnet = await dotnetTargets(workspacePath);
  const hasCMake = existsSync(path.join(workspacePath, 'CMakeLists.txt'));
  const hasMakefile = existsSync(path.join(workspacePath, 'Makefile'));
  const hasIno = topFiles.some(
    (f) => f.endsWith('.ino') || f.endsWith('.c') || f.endsWith('.cpp') || f.endsWith('.h'),
  );
  const hasPyFiles = topFiles.some((f) => f.endsWith('.py'));
  const hasShFiles = topFiles.some((f) => f.endsWith('.sh'));

  const layers = new Set<string>();
  if (
    hasPnpmWorkspace ||
    existsSync(path.join(workspacePath, 'apps')) ||
    existsSync(path.join(workspacePath, 'packages')) ||
    existsSync(path.join(workspacePath, 'services'))
  ) {
    layers.add('Multi-Layer / Monorepo');
  }
  if (
    existsSync(path.join(workspacePath, 'index.html')) ||
    existsSync(path.join(workspacePath, 'public')) ||
    existsSync(path.join(workspacePath, 'apps', 'web')) ||
    existsSync(path.join(workspacePath, 'apps', 'client')) ||
    existsSync(path.join(workspacePath, 'frontend')) ||
    topFiles.some((f) => f.endsWith('.tsx') || f.endsWith('.vue') || f.endsWith('.svelte'))
  ) {
    layers.add('Frontend / Web UI');
  }
  if (
    existsSync(path.join(workspacePath, 'apps', 'core')) ||
    existsSync(path.join(workspacePath, 'apps', 'api')) ||
    existsSync(path.join(workspacePath, 'apps', 'server')) ||
    existsSync(path.join(workspacePath, 'backend')) ||
    existsSync(path.join(workspacePath, 'server')) ||
    existsSync(path.join(workspacePath, 'api')) ||
    hasGoMod ||
    hasPyproject ||
    hasJvm ||
    dotnet.length > 0
  ) {
    layers.add('Backend / Service');
  }
  if (
    existsSync(path.join(workspacePath, 'prisma')) ||
    existsSync(path.join(workspacePath, 'drizzle')) ||
    existsSync(path.join(workspacePath, 'migrations')) ||
    topFiles.some((f) => f.includes('schema') || f.endsWith('.sql'))
  ) {
    layers.add('Database / Schema');
  }
  if (
    existsSync(path.join(workspacePath, 'src-tauri')) ||
    existsSync(path.join(workspacePath, 'electron')) ||
    existsSync(path.join(workspacePath, 'android')) ||
    existsSync(path.join(workspacePath, 'ios')) ||
    hasFlutter ||
    hasAndroid
  ) {
    layers.add('Desktop / Mobile Native');
  }
  if (hasPlatformIo || hasIno || existsSync(path.join(workspacePath, 'firmware'))) {
    layers.add('Embedded / Hardware Firmware');
  }
  if (
    hasShFiles ||
    existsSync(path.join(workspacePath, 'scripts')) ||
    existsSync(path.join(workspacePath, 'bin'))
  ) {
    layers.add('CLI / System Automation');
  }
  if (
    existsSync(path.join(workspacePath, 'Dockerfile')) ||
    existsSync(path.join(workspacePath, 'docker-compose.yml')) ||
    existsSync(path.join(workspacePath, 'compose.yaml'))
  ) {
    layers.add('Docker / Containers');
  }

  let hasBuildScript = false;
  let buildCommand: string | null = null;
  let detectedStack = 'Polyglot / Custom';

  if (hasPackageJson) {
    detectedStack = hasPnpmWorkspace
      ? `TypeScript / JS Monorepo (${pkgManager})`
      : `Node.js / TypeScript (${pkgManager})`;
    try {
      const raw = await readProjectText(workspacePath, 'package.json');
      const parsed = JSON.parse(raw ?? '{}') as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const scripts = parsed.scripts ?? {};
      const deps = { ...(parsed.dependencies ?? {}), ...(parsed.devDependencies ?? {}) };
      if (
        deps.electron ||
        deps['@tauri-apps/api'] ||
        deps['@capacitor/core'] ||
        deps.expo ||
        deps['react-native']
      ) {
        layers.add('Desktop / Mobile Native');
      }
      if (deps.electron) detectedStack = `Electron Desktop (${pkgManager})`;
      else if (deps['@capacitor/core']) detectedStack = `Capacitor Mobile (${pkgManager})`;
      else if (deps.expo || deps['react-native']) detectedStack = `React Native / Expo (${pkgManager})`;
      if (deps.fastify || deps.express || deps['@nestjs/core'] || deps.hono) layers.add('Backend / Service');
      if (deps['drizzle-orm'] || deps.prisma || deps['@prisma/client'] || deps.pg || deps['better-sqlite3']) {
        layers.add('Database / Schema');
      }
      if (typeof scripts.build === 'string') {
        hasBuildScript = true;
        buildCommand = `${pkgManager} run build`;
      } else if (typeof scripts.typecheck === 'string') {
        hasBuildScript = true;
        buildCommand = `${pkgManager} run typecheck`;
      } else if (typeof scripts.check === 'string') {
        hasBuildScript = true;
        buildCommand = `${pkgManager} run check`;
      } else if (typeof scripts.test === 'string') {
        hasBuildScript = true;
        buildCommand = `${pkgManager} test`;
      }
    } catch {
      // ignore invalid package.json
    }
  }

  if (hasPlatformIo) {
    detectedStack = 'PlatformIO / Embedded Firmware (ESP32/MCU)';
    hasBuildScript = true;
    buildCommand = buildCommand ?? 'pio run';
  } else if (hasFlutter) {
    detectedStack = 'Flutter (Dart)';
    hasBuildScript = true;
    buildCommand = buildCommand ?? 'flutter analyze && flutter test';
  } else if (hasCargo) {
    detectedStack = existsSync(path.join(workspacePath, 'src-tauri'))
      ? 'Rust + Tauri Desktop'
      : 'Rust / Cargo';
    hasBuildScript = true;
    buildCommand = buildCommand ?? 'cargo check';
  } else if (hasAndroid && !hasPackageJson) {
    detectedStack = 'Android (Gradle)';
    hasBuildScript = true;
    buildCommand = './gradlew assembleDebug';
  } else if (hasJvm && !hasPackageJson) {
    detectedStack = hasMaven ? 'Java / Kotlin (Maven)' : 'Java / Kotlin (Gradle)';
    hasBuildScript = true;
    buildCommand = hasMaven ? mavenCommand(workspacePath) : 'bash ./gradlew build';
  } else if (dotnet.length > 0 && !hasPackageJson) {
    detectedStack = '.NET';
    hasBuildScript = true;
    buildCommand = dotnetCommand(dotnet[0]!);
  } else if (hasGoMod) {
    detectedStack = 'Go Module';
    hasBuildScript = true;
    buildCommand = buildCommand ?? 'go build -o /dev/null ./...';
  } else if (hasPyproject || hasPyFiles) {
    detectedStack = hasShFiles ? 'Python + Shell Automation' : 'Python';
    hasBuildScript = true;
    buildCommand = buildCommand ?? PYTHON_COMPILE;
  } else if (hasCMake || hasIno) {
    detectedStack = hasIno ? 'Embedded C/C++ / Arduino Firmware' : 'C/C++ (CMake)';
    hasBuildScript = Boolean(hasMakefile || hasCMake);
    buildCommand = buildCommand ?? (hasMakefile ? 'make' : 'cmake --build build');
  } else if (hasShFiles) {
    detectedStack = 'Shell / Linux System Automation';
    hasBuildScript = true;
    buildCommand = buildCommand ?? 'bash -n *.sh';
  } else if (hasMakefile && !buildCommand) {
    detectedStack = 'Makefile Project';
    hasBuildScript = true;
    buildCommand = 'make';
  }

  return {
    hasPackageJson,
    hasBuildScript,
    detectedStack,
    buildCommand,
    detectedLayers: Array.from(layers),
  };
}

export async function detectDemoEntryRelPath(workspacePath: string): Promise<string | null> {
  if (!existsSync(workspacePath)) return null;

  // 1. Direct compiled bundles in root
  const directCandidates = [
    'dist/index.html',
    'dist/client/index.html',
    'dist/public/index.html',
    'dist/web/index.html',
    'build/index.html',
    'out/index.html',
    'apps/client/dist/index.html',
    'apps/web/dist/index.html',
    'apps/frontend/dist/index.html',
    'apps/game/dist/index.html',
  ];
  for (const rel of directCandidates) {
    if (existsSync(path.join(workspacePath, rel))) {
      return rel;
    }
  }

  // 2. Any apps/*/dist/index.html or packages/*/dist/index.html
  for (const parentDir of ['apps', 'packages']) {
    const parentAbs = path.join(workspacePath, parentDir);
    if (!existsSync(parentAbs)) continue;
    try {
      const subDirs = await readdir(parentAbs, { withFileTypes: true });
      for (const d of subDirs) {
        if (!d.isDirectory()) continue;
        for (const buildSub of ['dist/index.html', 'build/index.html']) {
          const candidateRel = path.posix.join(parentDir, d.name, buildSub);
          if (existsSync(path.join(workspacePath, candidateRel))) {
            return candidateRel;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. Static public/index.html or root index.html (only if it does NOT point to raw .ts/.tsx/.jsx)
  for (const staticRel of ['public/index.html', 'index.html']) {
    const abs = path.join(workspacePath, staticRel);
    if (!existsSync(abs)) continue;
    try {
      const html = (await readProjectText(workspacePath, staticRel)) ?? '';
      const referencesUnbuiltTs = /\bsrc\s*=\s*["'][^"']*\.(tsx|ts|jsx)\b/i.test(html);
      if (!referencesUnbuiltTs) {
        return staticRel;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/** What a look into a workspace's folder found. */
interface WorkspaceLook {
  files: Awaited<ReturnType<typeof collectWorkspaceFiles>>;
  pkg: Awaited<ReturnType<typeof inspectWorkspaceProject>>;
}

/** An agent writes there: its files are looked at again after this time, else after the longer one. */
const LOOK_WHILE_WORKING_MS = 10_000;
const LOOK_MS = 30_000;

/**
 * The last look into each workspace. Pages ask every few seconds, and a look walks the folder: it is
 * repeated once `stamp` (its commit, its run and its build) changed, or it is old.
 */
export class WorkspaceLooks {
  private readonly looks = new Map<string, { stamp: string; at: number; look: Promise<WorkspaceLook> }>();

  async at(workspacePath: string, stamp: string, working: boolean): Promise<WorkspaceLook> {
    const now = Date.now();
    const last = this.looks.get(workspacePath);
    if (last && last.stamp === stamp && now - last.at < (working ? LOOK_WHILE_WORKING_MS : LOOK_MS))
      return last.look;
    for (const [other, { at }] of this.looks) if (now - at > LOOK_MS) this.looks.delete(other);
    const look = this.take(workspacePath);
    this.looks.set(workspacePath, { stamp, at: now, look });
    look.catch(() => {
      if (this.looks.get(workspacePath)?.look === look) this.looks.delete(workspacePath);
    });
    return look;
  }

  private async take(workspacePath: string): Promise<WorkspaceLook> {
    const files = await collectWorkspaceFiles(workspacePath);
    return { files, pkg: await inspectWorkspaceProject(workspacePath, files.topFiles) };
  }
}

type StatusTicket = Pick<Ticket, 'id' | 'projectId' | 'key' | 'title' | 'status'>;
type StatusRun = Pick<
  Run,
  | 'id'
  | 'projectId'
  | 'ticketId'
  | 'worktreePath'
  | 'state'
  | 'persona'
  | 'branch'
  | 'prompt'
  | 'createdAt'
  | 'stateChangedAt'
  | 'endedAt'
>;

/** A project's tickets and runs, only as much of them as its status shows. */
export function statusRows(db: Db, projectId: string): { tickets: StatusTicket[]; runs: StatusRun[] } {
  return {
    tickets: db
      .select({
        id: tickets.id,
        projectId: tickets.projectId,
        key: tickets.key,
        title: tickets.title,
        status: tickets.status,
      })
      .from(tickets)
      .where(eq(tickets.projectId, projectId))
      .all()
      .map((ticket) => ({ ...ticket, status: ticket.status as Ticket['status'] })),
    runs: db
      .select({
        id: runs.id,
        projectId: runs.projectId,
        ticketId: runs.ticketId,
        worktreePath: runs.worktreePath,
        state: runs.state,
        persona: runs.persona,
        branch: runs.branch,
        // Its first line names a run without a ticket.
        prompt: sql<string>`substr(${runs.prompt}, 1, 200)`,
        createdAt: runs.createdAt,
        stateChangedAt: runs.stateChangedAt,
        endedAt: runs.endedAt,
      })
      .from(runs)
      .where(eq(runs.projectId, projectId))
      .all()
      .map((run) => ({
        ...run,
        state: run.state as Run['state'],
        persona: run.persona as Run['persona'],
        createdAt: run.createdAt.toISOString(),
        stateChangedAt: run.stateChangedAt.toISOString(),
        endedAt: run.endedAt?.toISOString() ?? null,
      })),
  };
}

const isActive = (run: Pick<Run, 'state'>) =>
  run.state === 'working' ||
  run.state === 'starting' ||
  run.state === 'queued' ||
  run.state === 'waiting_input';

export async function computeProjectStatusSummary(params: {
  project: Project;
  tickets: readonly StatusTicket[];
  runs: readonly StatusRun[];
  looks?: WorkspaceLooks;
  autoChainActive?: boolean;
  /** Recorded demo builds by target id (project settings `demoBuilds`). */
  demoBuilds?: Readonly<Record<string, DemoBuildRecord>>;
  /** Whether a build of the target is running or queued. */
  isBuilding?: (targetId: string, workspacePath: string) => boolean;
}): Promise<ProjectStatusSummary> {
  const {
    project,
    tickets,
    runs,
    looks = new WorkspaceLooks(),
    autoChainActive = false,
    demoBuilds = {},
    isBuilding = () => false,
  } = params;
  /** Build record, staleness (HEAD read from git's files: a few small reads) and build state. */
  const lookAt = async (targetId: string, workspacePath: string, run?: StatusRun) => {
    const demoBuild = demoBuilds[targetId] ?? null;
    const head = await workspaceHeadSha(workspacePath, project.path);
    const rebuilding = isBuilding(targetId, workspacePath);
    const stamp = JSON.stringify([head, demoBuild, rebuilding, run?.id, run?.state, run?.stateChangedAt]);
    const look = await looks.at(workspacePath, stamp, rebuilding || Boolean(run && isActive(run)));
    // A few names to look for, so a page someone just put there shows at once.
    const demoEntry = await detectDemoEntryRelPath(workspacePath);
    return {
      ...look,
      demoEntry,
      freshness: {
        demoBuild,
        demoStale: isDemoStale({ head, build: demoBuild, hasDemoEntry: Boolean(demoEntry) }),
        rebuilding,
      },
    };
  };
  const projectTickets = tickets.filter((t) => t.projectId === project.id);
  const projectRuns = runs
    .filter((r) => r.projectId === project.id)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const counts = {
    total: projectTickets.length,
    backlog: 0,
    ready: 0,
    in_progress: 0,
    review: 0,
    done: 0,
  };
  for (const t of projectTickets) {
    counts[t.status] = (counts[t.status] ?? 0) + 1;
  }

  const completionPercent =
    counts.total > 0 ? Math.round(((counts.done + counts.review * 0.75) / counts.total) * 100) : 0;

  const activeRunCount = projectRuns.filter(isActive).length;

  const ticketMap = new Map(projectTickets.map((t) => [t.id, t]));
  const targets: WorkspaceDemoTarget[] = [];

  // 1. Main workspace target
  const main = await lookAt(
    'main',
    project.path,
    projectRuns.find((r) => r.worktreePath === project.path),
  );
  const { files: mainFiles, pkg: mainPkg, demoEntry: mainDemoEntry } = main;
  targets.push({
    id: 'main',
    kind: 'main',
    label: `Main Workspace (${project.slug})`,
    ticketKey: null,
    ticketTitle: null,
    persona: null,
    runStatus: null,
    branch: project.defaultBranch,
    workspacePath: project.path,
    exists: existsSync(project.path),
    fileCount: mainFiles.fileCount,
    topFiles: mainFiles.topFiles,
    hasPackageJson: mainPkg.hasPackageJson,
    hasBuildScript: mainPkg.hasBuildScript,
    detectedStack: mainPkg.detectedStack,
    buildCommand: mainPkg.buildCommand,
    detectedLayers: mainPkg.detectedLayers,
    demoEntryRelPath: mainDemoEntry,
    demoUrl: mainDemoEntry ? `/api/projects/${project.id}/demo/main/` : null,
    updatedAt: project.createdAt,
    ...main.freshness,
  });

  // 2. Run worktree targets
  const seenPaths = new Set<string>([project.path]);
  for (const run of projectRuns) {
    if (!run.worktreePath || seenPaths.has(run.worktreePath)) continue;
    seenPaths.add(run.worktreePath);
    if (!existsSync(run.worktreePath)) continue;

    const ticket = run.ticketId ? ticketMap.get(run.ticketId) : undefined;
    const worktree = await lookAt(run.id, run.worktreePath, run);
    const { files: wtFiles, pkg: wtPkg, demoEntry: wtDemoEntry } = worktree;
    const shortId = run.id.slice(0, 8);
    const fallbackTitle = run.prompt.split('\n')[0]?.slice(0, 48) || `Run ${shortId}`;
    const label = ticket ? `${ticket.key}: ${ticket.title}` : `${fallbackTitle} (${shortId})`;

    targets.push({
      id: run.id,
      kind: 'worktree',
      label,
      ticketKey: ticket?.key ?? null,
      ticketTitle: ticket?.title ?? fallbackTitle,
      persona: run.persona,
      runStatus: run.state,
      branch: run.branch,
      workspacePath: run.worktreePath,
      exists: true,
      fileCount: wtFiles.fileCount,
      topFiles: wtFiles.topFiles,
      hasPackageJson: wtPkg.hasPackageJson,
      hasBuildScript: wtPkg.hasBuildScript,
      detectedStack: wtPkg.detectedStack,
      buildCommand: wtPkg.buildCommand,
      detectedLayers: wtPkg.detectedLayers,
      demoEntryRelPath: wtDemoEntry,
      demoUrl: wtDemoEntry ? `/api/projects/${project.id}/demo/${run.id}/` : null,
      updatedAt: run.endedAt ?? run.stateChangedAt ?? run.createdAt,
      ...worktree.freshness,
    });
  }

  const slugName = path.basename(project.path);
  return {
    projectId: project.id,
    workspaceRoot: project.path,
    hostBindHint: `./workspaces/${slugName}`,
    ticketCounts: counts,
    completionPercent: Math.min(100, Math.max(0, completionPercent)),
    activeRunCount,
    autoChainActive,
    targets,
  };
}

/** Factory orchestration: request attachments, the orchestrator prompt and agent-written ticket drafts. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
  activePersonas,
  BUILTIN_PERSONAS,
  type FactoryAttachmentInput,
  NewTicketsFile,
  ROUTE_TAG,
  withoutRouteTag,
} from '@emberline/protocol';
import type { z } from 'zod';
import { execGitFile } from '../git-exec.js';
import { type AgentFileRejection, keepRejected, parseAgentFile } from './agent-files.js';
import { writeNewWorkspaceFile } from './files.js';
import { readProjectBytes } from './project-text.js';

/** Safe characters only (`[A-Za-z0-9._-]`), runs of others become one `-`, no leading/trailing `-`. */
export function sanitizeAttachmentName(name: string, fallback: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || fallback;
}

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|svg|ico)$/i;

/** Where a task's files are, inside the project's own folder; each is `<time>-<number>-<name>`. */
export const TASK_ATTACHMENTS_DIR = '.emberline/attachments';

/** Stores a new task's files in the workspace and returns the list its agent reads them from. */
export async function persistTaskAttachments(
  workspacePath: string,
  attachments: readonly FactoryAttachmentInput[],
): Promise<string> {
  if (attachments.length === 0) return '';
  const ts = Date.now();
  const lines: string[] = [];
  for (const [i, att] of attachments.entries()) {
    const safeName = sanitizeAttachmentName(att.name, `file-${i + 1}`);
    const rel = path.join(TASK_ATTACHMENTS_DIR, `${ts}-${i + 1}-${safeName}`);
    const stored = path.join(workspacePath, rel);
    await writeNewWorkspaceFile(
      workspacePath,
      rel,
      Buffer.from(att.dataBase64.replace(/^data:[^;]+;base64,/, ''), 'base64'),
    );
    const kind = att.mimeType.startsWith('image/') || IMAGE_FILE.test(safeName) ? 'image' : 'file';
    lines.push(`- \`${stored}\` (${kind})`);
  }
  return `## Attached files\n\nOpen each one with your \`Read\` tool before you start.\n\n${lines.join('\n')}`;
}

/** A task's text with `files` (from persistTaskAttachments) in its list of files, above its route tag. */
export function withAttachedFiles(text: string, files: string): string {
  const added = files.split('\n').filter((line) => line.startsWith('- `'));
  const lines = text.split('\n');
  const last = lines.findLastIndex((line) => line.startsWith('- ') && line.includes(TASK_ATTACHMENTS_DIR));
  if (last >= 0) return lines.toSpliced(last + 1, 0, ...added).join('\n');
  const tag = ROUTE_TAG.exec(text)?.[0];
  return [tag ? withoutRouteTag(text) : text.trimEnd(), files, tag].filter(Boolean).join('\n\n');
}

const TITLE_MAX = 120;

/**
 * The title and text of a task described in one box: its first line is the title, and the text holds
 * the rest, or everything when the first line was too long for a title.
 */
export function splitTaskPrompt(
  prompt: string,
  attachmentNames: readonly string[] = [],
): { title: string; text: string } {
  const trimmed = prompt.trim();
  if (!trimmed) {
    const [first = 'the attached file', ...more] = attachmentNames;
    return {
      title: `Work from ${first}${more.length > 0 ? ` and ${more.length} more` : ''}`.slice(0, 200),
      text: 'The attached files say what to do. Inspect them and make the change they describe.',
    };
  }
  const [head = '', ...rest] = trimmed.split('\n');
  const line = head.trim();
  if (line.length <= TITLE_MAX) return { title: line, text: rest.join('\n').trim() };
  const cut = line.slice(0, TITLE_MAX - 1);
  return {
    title: `${cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : undefined)}…`,
    text: trimmed,
  };
}

/** What each predefined specialist is for, in the planner's words. */
const SPECIALISTS: Record<string, string> = {
  architect:
    ' (when cross-layer contracts, monorepo packages, or system protocols change): Module boundaries, shared schemas/types, or hardware/IPC contracts.',
  dba: ' (when persistence/database schemas change): Database tables, migrations, indexes, or storage models.',
  coder:
    ': Core business logic, backend services/APIs, CLI/system automation scripts, desktop/native state, build/packaging, or embedded firmware implementation.',
  ui_ux:
    ' (when user-facing surfaces exist): Web/Portal pages, forms, dashboards, desktop/mobile GUI views, brand assets, or interactive CLI/TUI output ergonomics.',
  qa: ": Unit/integration/E2E tests, safety/regression checks, and running the project's build/compile verification pipeline.",
};

/** The specialists a plan can give work to: the predefined ones that are still there, and added ones. */
export function specialistLines(): string {
  return activePersonas()
    .filter((p) => p.id !== 'product_owner')
    .map((p) =>
      SPECIALISTS[p.id] !== undefined && p.hint === BUILTIN_PERSONAS[p.basedOn].hint
        ? `   - \`${p.id}\`${SPECIALISTS[p.id]}`
        : `   - \`${p.id}\` (${p.label})${p.hint ? `: ${p.hint}` : ''}`,
    )
    .join('\n');
}

/** Title of the `[Factory]` ticket for a request: its first line, cut at 120 chars. */
export function factoryTicketTitle(prompt: string): string {
  return `[Factory] ${prompt.split('\n')[0]?.trim().slice(0, 120) || 'Feature Request'}`;
}

export function buildFactoryOrchestratorPrompt(
  userRequest: string,
  autoDispatch = true,
  attachmentContext = '',
  maxParallelTickets = 2,
): string {
  const attachmentSection = attachmentContext.trim()
    ? `\n### Attached Reference Files & Visual Assets (Uploaded by User):\n${attachmentContext.trim()}\n`
    : '';

  return `## AI Coding Factory — Feature Request & Multi-Layer Specialist Delegation

User Request:
"""
${userRequest.trim()}
"""
${attachmentSection}
### Your Mission (as Lead Product Owner & Factory Orchestrator):
1. **Inspect Architecture & Attached Files:** Read \`PROJECT.md\`, inspect any **Attached Reference Files / Images** listed above using your \`Read\` tool, and inspect the repository structure so you understand the project's exact stack and layers (e.g., Full-Stack Web/Portal, Multi-Package Monorepo, Backend API/Microservice, Multi-Agent Platform, Desktop/Mobile App, CLI/System Automation, or Embedded/IoT Firmware).
2. **Refine Specification:** Translate the user's request (and any attached specs/diagrams/screenshots) into a clear engineering specification and update \`PROJECT.md\` if needed.
3. **Delegate to Specialist Personas (DO NOT implement the entire feature yourself):**
   Break the work down into concrete, non-overlapping sub-tasks for the relevant specialist personas based on the project's architecture:
${specialistLines()}
   **Order the work:** give every ticket a short unique \`ref\` and list the refs of the tickets it needs in \`dependsOn\`. Refs are lowercase letters, digits and hyphens, start with a letter or digit, up to 40 characters (e.g. \`brand-assets\`); a ticket has up to 10 \`dependsOn\` entries; an existing ticket is referenced by its key, e.g. \`MPG-12\`.
   - Producers come before consumers: assets, schemas, contracts, and migrations first, then the code that uses them.
   - Builds, packaging, and integration depend on everything they package or wire together.
   - QA depends on the tickets whose work it verifies.
   - Work that is truly independent gets no \`dependsOn\`, so it can run in parallel.
   - Keep chains short; do not chain tickets that do not need each other's output.
   - A ticket's priority (0–3) only breaks ties between tickets that are ready at the same time; dependencies, not priority, decide the order.
   - **No duplicates:** before writing tickets, check the project's existing open and done tickets (listed under \`## Existing tickets\` at the end of this task when there are any). Never create a second ticket for a change one already covers (e.g. two "split the big pages" tickets); name the existing ticket's key in \`dependsOn\` instead.
   - **Every ticket body has a \`## Target Files\` section** listing, one per line, the repo-relative paths (globs allowed, e.g. \`apps/web/src/board/**\`) the ticket will create or edit. Emberline does not run two tickets at once whose target files overlap.
   - Two tickets of this batch that edit the same code file must not run in parallel: add a \`dependsOn\` between them (the one whose output the other builds on comes first).
   - Leave \`PROJECT.md\` edits to the ticket that owns that milestone; other tickets do not list or edit \`PROJECT.md\`.
   *(If the user attached images, screenshots, schemas, logs, or reference files above, ALWAYS copy their exact Absolute Paths into the \`body\` of the relevant delegated tickets so those specialists can inspect or use them!)*
4. **Write Delegated Tickets to \`.emberline/new-tickets.json\`:**
   Create the directory \`.emberline\` if needed and write \`.emberline/new-tickets.json\` with the exact JSON structure below (include only the tickets relevant to this request; this example builds an Android APK):
   \`\`\`json
   {
     "autoDispatch": ${autoDispatch ? 'true' : 'false'},
     "tickets": [
       { "ref": "brand-assets", "title": "UI/UX: app icon, splash and store graphics", "persona": "ui_ux", "priority": 2, "body": "## Objective\\n...\\n\\n## Target Files\\n...\\n\\n## Acceptance Criteria\\n- ..." },
       { "ref": "android-shell", "title": "Core / Build: Capacitor Android shell", "persona": "coder", "priority": 2, "body": "## Objective\\n...\\n\\n## Target Files\\n- android/**\\n- capacitor.config.ts" },
       { "ref": "apk-build", "title": "Core / Build: wire the branding into android/ and build the signed APK", "persona": "coder", "priority": 2, "dependsOn": ["brand-assets", "android-shell"], "body": "## Objective\\n..." },
       { "ref": "qa", "title": "QA & Build Verification: install and smoke-test the APK", "persona": "qa", "priority": 1, "dependsOn": ["apk-build"], "body": "## Objective\\n..." }
     ]
   }
   \`\`\`
   *(Keep \`.emberline/new-tickets.json\` on disk when you finish; Emberline Core will automatically ingest it, create the tickets on the Kanban Board, and sync your \`PROJECT.md\` update to \`main\`. Emberline starts each ticket as soon as every ticket it depends on is merged into main, up to ${maxParallelTickets} tickets of this project at once; tickets without dependencies start right away.)*
5. **Autonomous Execution Rule (CRITICAL):** Do NOT ask the user clarifying questions and do NOT wait for confirmation. Always select the cleanest architecture-appropriate design that fits \`PROJECT.md\` and write \`.emberline/new-tickets.json\` in this turn.`;
}

/** Why a tickets file was consumed without creating tickets. */
export type TicketsFileSkip = 'inherited' | 'duplicate';

export interface TicketsFileHooks {
  /** A file that is not valid JSON or not a valid batch: where it was kept, and why. */
  onRejected?: (rejection: AgentFileRejection) => void;
  /**
   * Whether the file is the one the run's branch started with (`relPath` is relative to the
   * workspace): such a file came from main, not from this run, and creates no tickets.
   */
  isInherited?: (relPath: string, raw: Buffer) => Promise<boolean>;
  /**
   * Called synchronously with a valid file's sha256 just before it is imported: false when that
   * content was imported before (the file is skipped), true after recording it.
   */
  claim?: (sha256: string) => boolean;
  onSkipped?: (reason: TicketsFileSkip, file: string, sha256: string) => void;
  /** Called synchronously right before a file is consumed: false leaves it for a later pass. */
  proceed?: () => boolean;
}

/** One tickets file's drafts. */
export type TicketsFileBatch<T = NewTicketsFile> = T & { sha256: string };

/**
 * Reads and consumes the drafts files an agent wrote: `new-tickets.json`, then `tickets.json`, so one
 * pass imports both. A file that is not valid JSON or not a valid batch is moved to
 * `*.rejected.json` so it is not read again; `onRejected` hears the first issue, so the run can say
 * so instead of failing silently. A file the hooks skip
 * (inherited from main, or already imported) is removed too. Once `proceed` says no, no file is
 * consumed: the ones left wait for a later pass, which reads them all.
 */
export async function ingestAgentTicketsFiles<S extends z.ZodType<object> = typeof NewTicketsFile>(
  workspacePath: string,
  hooks: TicketsFileHooks = {},
  /** What a file must hold. */
  schema: S = NewTicketsFile as unknown as S,
): Promise<TicketsFileBatch<z.output<S>>[]> {
  const { onRejected, isInherited, claim, onSkipped, proceed } = hooks;
  const batches: TicketsFileBatch<z.output<S>>[] = [];
  for (const name of ['new-tickets.json', 'tickets.json']) {
    const relPath = `.emberline/${name}`;
    const filePath = path.join(workspacePath, '.emberline', name);
    if (!existsSync(filePath)) continue;
    let raw: Buffer;
    try {
      const bytes = await readProjectBytes(workspacePath, relPath);
      if (bytes === null) continue;
      raw = bytes;
    } catch (error) {
      if (proceed && !proceed()) break;
      const issue = `unreadable: ${error instanceof Error ? error.message : String(error)}`;
      onRejected?.(await keepRejected(workspacePath, relPath, issue));
      continue;
    }
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const inherited = isInherited ? await isInherited(relPath, raw).catch(() => false) : false;
    if (proceed && !proceed()) break;
    if (inherited) {
      await rm(filePath, { force: true });
      onSkipped?.('inherited', name, sha256);
      continue;
    }
    const read = parseAgentFile(raw.toString('utf-8'), schema);
    if (!read.ok) {
      onRejected?.(await keepRejected(workspacePath, relPath, read.issue));
      continue;
    }
    await rm(filePath, { force: true });
    if (claim && !claim(sha256)) {
      onSkipped?.('duplicate', name, sha256);
      continue;
    }
    batches.push({ ...read.data, sha256 });
  }
  return batches;
}

/**
 * Whether `relPath` is committed at `ref` with exactly the bytes `raw` (hardened `ls-tree` and
 * `cat-file`; the size from the tree is checked before the blob is read). False when it is not
 * committed there, or on any git error.
 */
export async function committedWithContent(
  workspacePath: string,
  ref: string,
  relPath: string,
  raw: Buffer,
): Promise<boolean> {
  const inDir = { cwd: workspacePath };
  const tree = await execGitFile(['ls-tree', '-l', '-z', ref, '--', relPath], inDir).catch(() => ({
    stdout: '',
  }));
  const record = tree.stdout.split('\0').find(Boolean);
  if (!record) return false;
  const tab = record.indexOf('\t');
  const [mode, type, oid, size] = record.slice(0, tab).split(/\s+/);
  if (
    record.slice(tab + 1) !== relPath ||
    mode === '120000' ||
    type !== 'blob' ||
    !oid ||
    !/^[0-9a-f]{40,64}$/.test(oid)
  ) {
    return false;
  }
  if (Number(size) !== raw.length) return false;
  const blob = await execGitFile(['cat-file', 'blob', oid], {
    ...inDir,
    encoding: 'buffer',
    maxBuffer: Math.max(raw.length + 1, 64 * 1024),
  });
  return blob.stdout.equals(raw);
}

/**
 * The commit a run's branch started from (its merge-base with the main workspace's branch), or
 * HEAD when there is no such branch or no common history.
 */
export async function runBranchBase(worktreePath: string, mainBranch: string | null): Promise<string> {
  if (!mainBranch) return 'HEAD';
  const res = await execGitFile(['merge-base', 'HEAD', `refs/heads/${mainBranch}`], {
    cwd: worktreePath,
  }).catch(() => ({ stdout: '' }));
  return res.stdout.trim() || 'HEAD';
}

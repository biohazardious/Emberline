import { existsSync, lstatSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  type AgentId,
  type AgentModelId,
  type CrossCriticIssue,
  CrossCriticResult,
  type FactorySettings,
  isKnownAgent,
  type Run,
  type SlopAuditGrade,
  SlopAuditReport,
  type SlopIssue,
  selectProviderModelByRank,
} from '@emberline/protocol';
import { conflict } from '../errors.js';
import { execGitFile } from '../git-exec.js';
import { isRunnerUnavailable } from '../command-exec.js';
import { SECRET_PATTERNS } from '../secrets/patterns.js';
import { maskNonCode } from './code-mask.js';
import { readProjectText, writeProjectText } from './project-text.js';
import {
  buildRivalPrompt,
  type LocalReviewer,
  runRivalReview,
  withReviewDiff,
  supportsRivalReview,
} from './rival-critic.js';

const IGNORED_PATH_SEGMENTS = [
  'node_modules/',
  'dist/',
  'build/',
  '.next/',
  '.emberline/',
  '.git/',
  'coverage/',
];

const IGNORED_FILENAMES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb']);

/** Languages only looked through for secrets, whose tests are told by their folder and name. */
const LATER_LANGUAGES = new Set([
  '.java',
  '.kt',
  '.kts',
  '.groovy',
  '.gradle',
  '.scala',
  '.cs',
  '.fs',
  '.vb',
  '.dart',
  '.php',
  '.rb',
  '.swift',
  '.m',
  '.mm',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.hpp',
  '.lua',
  '.pl',
  '.ex',
  '.exs',
]);

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.css',
  '.scss',
  '.html',
  '.vue',
  '.svelte',
  '.py',
  '.go',
  '.rs',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.sh',
  '.env',
  '.pem',
  '.key',
  '.mts',
  '.cts',
  '.astro',
  '.json5',
  '.jsonc',
  '.ini',
  '.cfg',
  '.conf',
  '.config',
  '.properties',
  '.xml',
  '.plist',
  '.tf',
  '.tfvars',
  '.bash',
  '.zsh',
  '.ps1',
  ...LATER_LANGUAGES,
]);

const SAFE_ENV_TEMPLATES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.test',
  '.env.defaults',
]);

export function isForbiddenSecretFile(relPath: string): boolean {
  const base = path.basename(relPath.replace(/\\/g, '/')).toLowerCase();
  if (SAFE_ENV_TEMPLATES.has(base)) return false;
  if (base === '.env' || (base.startsWith('.env.') && !SAFE_ENV_TEMPLATES.has(base))) {
    return true;
  }
  if (
    base === 'id_rsa' ||
    base === 'id_ed25519' ||
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base === 'credentials.json' ||
    base === 'service-account.json'
  ) {
    return true;
  }
  return false;
}

function isCodeHygieneFile(relPath: string): boolean {
  const ext = path.extname(relPath).toLowerCase();
  return [
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.css',
    '.scss',
    '.html',
    '.vue',
    '.svelte',
    '.py',
    '.go',
    '.rs',
  ].includes(ext);
}

function isAuditableFile(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  if (IGNORED_PATH_SEGMENTS.some((seg) => normalized.includes(seg))) return false;
  const base = path.basename(normalized);
  if (IGNORED_FILENAMES.has(base)) return false;
  if (base.endsWith('.min.js') || base.endsWith('.min.css') || base.endsWith('.d.ts')) return false;
  if (isForbiddenSecretFile(normalized)) return true;
  if (base.startsWith('.env')) return true;
  const ext = path.extname(base).toLowerCase();
  return SOURCE_EXTENSIONS.has(ext);
}

function redactToken(token: string): string {
  if (token.length <= 10) return '****REDACTED****';
  return `${token.slice(0, 6)}****REDACTED****${token.slice(-3)}`;
}

export function detectSecretLeakInLine(
  file: string,
  rawLine: string,
): { message: string; fixHint: string; redactedSnippet: string } | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  const base = path.basename(file).toLowerCase();
  if (SAFE_ENV_TEMPLATES.has(base)) return null;

  for (const pat of SECRET_PATTERNS) {
    const m = pat.regex.exec(trimmed);
    if (m) {
      const redacted = trimmed.replace(pat.regex, (match) => redactToken(match)).slice(0, 140);
      return {
        message: `Secret Guard: Hardcoded ${pat.name} detected.`,
        fixHint: pat.hint,
        redactedSnippet: redacted,
      };
    }
  }

  // Generic high-confidence credential assignment check in code or .env files
  const assignMatch =
    /\b(api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key|jwt[_-]?secret|db[_-]?password)\b['"]?\s*(?:=>|[:=])\s*['"`]([^'"`\s]{16,})['"`]/i.exec(
      trimmed,
    );
  if (assignMatch) {
    const keyName = assignMatch[1]!;
    const val = assignMatch[2]!;
    const isSafePlaceholder =
      /^(?:your[_-]|example|changeme|placeholder|dummy|test|mock|fake|xxx|todo|none|null|undefined|\$\{|process\.env|<)/i.test(
        val,
      ) || /^[a-z_]+$/i.test(val);
    if (!isSafePlaceholder && !isTestFile(file) && !isTestOfLaterLanguage(file)) {
      const redacted = trimmed.replace(val, redactToken(val)).slice(0, 140);
      return {
        message: `Secret Guard: Hardcoded credential assigned to \`${keyName}\`.`,
        fixHint: `Replace the hardcoded string on \`${keyName}\` with \`process.env.${keyName.toUpperCase()}\` and document a placeholder in \`.env.example\`.`,
        redactedSnippet: redacted,
      };
    }
  }

  return null;
}

function isTestFile(relPath: string): boolean {
  return /\.(test|spec)\.[a-z0-9]+$/i.test(relPath) || relPath.includes('__tests__/');
}

/** FooTest.java, foo_test.dart, src/test/…, tests/…: made-up keys are usual there. */
function isTestOfLaterLanguage(relPath: string): boolean {
  return (
    LATER_LANGUAGES.has(path.extname(relPath).toLowerCase()) &&
    (/(?:[a-z0-9]Tests?|[a-z0-9]Spec|_test|_spec)\.[a-z]+$/.test(relPath) ||
      /(?:^|\/)(?:tests?|spec)\//i.test(relPath))
  );
}

function computeGrade(score: number): SlopAuditGrade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

interface DiffAddedLine {
  file: string;
  line: number;
  content: string;
}

/**
 * The lines a diff adds, and every file it names. A hunk says how many lines it has, so what one adds
 * is never taken for a header of the diff, whatever it begins with.
 */
function readAddedLines(diff: string): { files: string[]; lines: DiffAddedLine[] } {
  const files: string[] = [];
  const lines: DiffAddedLine[] = [];
  let file: string | null = null;
  let line = 0;
  /** How many lines of the new file the hunk still has. */
  let left = 0;
  /** The width of what stands before each line: one mark for each parent of a merge commit. */
  let marks = 1;
  for (const raw of diff.split('\n')) {
    if (left > 0) {
      const mark = raw.slice(0, marks);
      if (mark.includes('-') || raw.startsWith('\\')) continue;
      if (file && mark.includes('+')) lines.push({ file, line, content: raw.slice(marks) });
      line += 1;
      left -= 1;
      continue;
    }
    const hunk = /^(@@+) (?:-\d+(?:,\d+)? )+\+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (hunk) {
      marks = hunk[1]!.length - 1;
      line = Number(hunk[2]);
      left = Number(hunk[3] ?? 1);
    } else if (raw.startsWith('+++ ')) {
      file = addedFileOf(raw);
      if (file) files.push(file);
    }
  }
  return { files, lines };
}

async function walkWorkspaceAuditableFiles(rootDir: string, relPrefix = '', depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const found: string[] = [];
  let entries;
  try {
    entries = await readdir(path.join(rootDir, relPrefix), { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (
      (entry.name.startsWith('.') && !entry.name.startsWith('.env')) ||
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === 'build'
    ) {
      continue;
    }
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const sub = await walkWorkspaceAuditableFiles(rootDir, rel, depth + 1);
      found.push(...sub);
    } else if (entry.isFile() && isAuditableFile(rel)) {
      found.push(rel);
    }
  }
  return found;
}

/** The commit the main workspace has checked out, whatever its branch is called; the workspace comes first in the list. */
async function workspaceHead(worktreePath: string): Promise<string | undefined> {
  const list = await execGitFile(['worktree', 'list', '--porcelain'], { cwd: worktreePath }).catch(() => ({
    stdout: '',
  }));
  return /^HEAD ([0-9a-f]+)$/m.exec(list.stdout.split('\n\n')[0]!)?.[1];
}

/**
 * The commit a run's branch started from (merge-base with main or master, or with what the main
 * workspace has checked out where neither exists), or null when it is the main line itself.
 */
export async function branchBase(workspacePath: string): Promise<string | null> {
  const head = (
    await execGitFile(['rev-parse', 'HEAD'], { cwd: workspacePath }).catch(() => ({ stdout: '' }))
  ).stdout.trim();
  for (const candidate of ['main', 'master', await workspaceHead(workspacePath)]) {
    if (!candidate) continue;
    const base = (
      await execGitFile(['merge-base', 'HEAD', candidate], { cwd: workspacePath }).catch(() => ({
        stdout: '',
      }))
    ).stdout.trim();
    if (base) return base === head ? null : base;
  }
  return null;
}

/** The audit's own format, whatever the repository's config says: names with other letters or prefixes would be missed. */
const DIFF_FORMAT = [
  '--unified=0',
  '--no-color',
  '--no-ext-diff',
  // A run can call any file binary or converted in .gitattributes, and its lines would not be shown.
  '--text',
  '--no-textconv',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];
const PLAIN_NAMES = ['-c', 'core.quotePath=false'];

/** The file a diff's `+++` line names; null for a deleted one. */
const addedFileOf = (line: string): string | null => /^\+\+\+ ("?)b\/(.*?)\1\s*$/.exec(line)?.[2] ?? null;

/** Git that reads only the real objects (no replace refs or grafts an agent could plant). */
const REAL_OBJECTS = {
  args: ['-c', 'core.commitGraph=false', '-c', 'core.useReplaceRefs=false'],
  env: { GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null' },
};

/**
 * The lines the worktree's files add over `upstream` (a commit), as `file\0line` keys on the
 * worktree's side; null when that diff cannot be read (then nothing is left out).
 */
async function linesAddedOver(workspacePath: string, upstream: string): Promise<Set<string> | null> {
  try {
    const { stdout } = await execGitFile(
      [...REAL_OBJECTS.args, ...PLAIN_NAMES, 'diff', upstream, ...DIFF_FORMAT, '--'],
      { cwd: workspacePath, env: REAL_OBJECTS.env, maxBuffer: 8 * 1024 * 1024 },
    );
    return new Set(readAddedLines(stdout).lines.map(({ file, line }) => `${file}\0${line}`));
  } catch {
    return null;
  }
}

/**
 * Whether everything a run's worktree has committed is on main already: on `main` or `master`, or on
 * the branch the main workspace has checked out.
 */
async function nothingCommitted(worktreePath: string): Promise<boolean> {
  const inWorktree = { cwd: worktreePath };
  for (const main of ['main', 'master', await workspaceHead(worktreePath)]) {
    if (!main) continue;
    const onMain = await execGitFile(['merge-base', '--is-ancestor', 'HEAD', main], inWorktree).then(
      () => true,
      () => false,
    );
    if (onMain) return true;
  }
  return false;
}

/** One answer of git the audit reads at once. */
const DIFF_BYTES = 8 * 1024 * 1024;

/**
 * What the workspace changed since `base`. A diff too large to read at once is read in parts, without
 * the files the audit leaves out anyway; one file that is too large alone fails it.
 */
async function diffSince(workspacePath: string, base: string): Promise<string> {
  const git = async (...args: string[]) =>
    (
      await execGitFile([...PLAIN_NAMES, 'diff', base, ...args], {
        cwd: workspacePath,
        maxBuffer: DIFF_BYTES,
      })
    ).stdout;
  const read = async (files: string[]): Promise<string> => {
    try {
      return await git(...DIFF_FORMAT, '--', ...files.map((f) => `:(top,literal)${f}`));
    } catch (error) {
      if (files.length < 2) throw error;
      const half = Math.ceil(files.length / 2);
      return `${await read(files.slice(0, half))}\n${await read(files.slice(half))}`;
    }
  };
  try {
    return await git(...DIFF_FORMAT);
  } catch {
    const files = (await git('--name-only', '-z')).split('\0').filter((f) => f && isAuditableFile(f));
    const parts: string[] = [];
    for (let i = 0; i < files.length; i += 200) parts.push(await read(files.slice(i, i + 200)));
    return parts.join('\n');
  }
}

/** Nobody can say what a run changed: its work was not checked, which is no pass. */
const unreadableDiff = (error: unknown): unknown =>
  isRunnerUnavailable(error)
    ? error
    : conflict(
        'The changes are too large or could not be read, so they were not checked.',
        'diff_unreadable',
      );

async function collectDiffAddedLines(
  workspacePath: string,
  upstream?: string,
): Promise<{
  files: string[];
  addedLines: DiffAddedLine[];
}> {
  if (!existsSync(workspacePath)) {
    return { files: [], addedLines: [] };
  }

  const hasGit = existsSync(path.join(workspacePath, '.git'));
  // A linked worktree is a run's: whatever it did not change is not its to answer for.
  const runWorktree = hasGit && statSync(path.join(workspacePath, '.git')).isFile();
  let ownDiffRead = false;
  let rawDiff = '';
  if (hasGit) {
    try {
      // B18: audit everything the branch changed since it left main (all its commits plus
      // uncommitted work), not just the last commit: a secret committed early stays found.
      const base = await branchBase(workspacePath);
      rawDiff = await diffSince(workspacePath, base ?? 'HEAD');
      if (!rawDiff.trim() && !(runWorktree && (await nothingCommitted(workspacePath)))) {
        const { stdout: headDiff } = await execGitFile(
          [...PLAIN_NAMES, 'show', '--format=', ...DIFF_FORMAT, 'HEAD'],
          { cwd: workspacePath, maxBuffer: 8 * 1024 * 1024 },
        ).catch(async () =>
          execGitFile([...PLAIN_NAMES, 'diff', 'HEAD~1..HEAD', ...DIFF_FORMAT], {
            cwd: workspacePath,
            maxBuffer: 8 * 1024 * 1024,
          }),
        );
        rawDiff = headDiff;
      }
      ownDiffRead = runWorktree;
    } catch (error) {
      if (runWorktree) throw unreadableDiff(error);
      rawDiff = '';
    }
  }

  const read = readAddedLines(rawDiff);
  const filesSet = new Set(read.files.filter(isAuditableFile));
  const addedLines = read.lines.filter((l) => filesSet.has(l.file));

  // A merge of `upstream` (origin's tip core recorded for the pull's own ticket) brings in lines
  // its run never wrote, already published there: only the lines it adds over upstream are its own.
  // Untracked files below are the run's whatever upstream holds.
  let upstreamApplied = false;
  if (hasGit && upstream && addedLines.length > 0) {
    const own = await linesAddedOver(workspacePath, upstream);
    if (own) {
      upstreamApplied = true;
      const kept = addedLines.filter((l) => own.has(`${l.file}\0${l.line}`));
      // A file only upstream's lines came into is upstream's; one with no added lines (an empty
      // new file) stays the run's.
      const hadLines = new Set(addedLines.map((l) => l.file));
      const keptFiles = new Set(kept.map((l) => l.file));
      for (const f of hadLines) if (!keptFiles.has(f)) filesSet.delete(f);
      addedLines.splice(0, addedLines.length, ...kept);
    }
  }

  if (hasGit) {
    try {
      const { stdout: statusOut } = await execGitFile(['status', '--porcelain', '-uall', '-z'], {
        cwd: workspacePath,
        maxBuffer: DIFF_BYTES,
      });
      for (const line of statusOut.split('\0')) {
        if (!line.startsWith('?? ')) continue;
        const relFile = line.slice(3);
        if (!relFile || filesSet.has(relFile) || !isAuditableFile(relFile)) continue;
        const absFile = path.join(workspacePath, relFile);
        if (!existsSync(absFile)) continue;
        try {
          const content = await readProjectText(workspacePath, relFile);
          if (content === null) continue;
          filesSet.add(relFile);
          const fileLines = content.split('\n');
          for (let i = 0; i < fileLines.length; i += 1) {
            addedLines.push({
              file: relFile,
              line: i + 1,
              content: fileLines[i]!,
            });
          }
        } catch (error) {
          // A link or a pipe brings no lines; a file nobody could read was not checked.
          if (runWorktree && lstatSync(absFile, { throwIfNoEntry: false })?.isFile()) throw error;
        }
      }
    } catch (error) {
      if (runWorktree) throw unreadableDiff(error);
      // ignore if not a git repo
    }
  }

  // Fallback for non-git workspaces or fresh directories (not a diff that was all upstream's)
  if (filesSet.size === 0 && !upstreamApplied && !ownDiffRead) {
    const walkedFiles = await walkWorkspaceAuditableFiles(workspacePath);
    for (const relFile of walkedFiles.slice(0, 25)) {
      try {
        const content = await readProjectText(workspacePath, relFile);
        if (content === null) continue;
        filesSet.add(relFile);
        const fileLines = content.split('\n');
        for (let i = 0; i < fileLines.length; i += 1) {
          addedLines.push({
            file: relFile,
            line: i + 1,
            content: fileLines[i]!,
          });
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    files: Array.from(filesSet),
    addedLines,
  };
}

/** Ends every gate feedback prompt: a false positive is reported, never "fixed" by weakening content. */
export const FALSE_POSITIVE_NOTE =
  'If an item is a false positive (legitimate content, such as UI copy or docs that name a pattern), leave it as it is and say so in your turn summary; never reword, weaken or remove legitimate content just to pass this check.';

const SCRIPT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
/** JSX is read in these; a `.ts` file's `<T>` is a type. */
const JSX_EXTENSIONS = new Set(['.tsx', '.jsx', '.js']);
/** Larger files are checked line by line only (a string that spans lines is then read as code). */
const MAX_MASKED_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Each added line of a script file as code: string, template and JSX text blanked (code-mask.ts),
 * so UI copy or a message naming `console.log` is no finding; comments still count. The whole file
 * is read once, so a string or JSX text that spans lines is known as such; a line the file no longer
 * has as the diff shows it is masked alone.
 */
function scriptCodeReader(workspacePath: string): (entry: DiffAddedLine) => Promise<string> {
  const files = new Map<string, Promise<{ raw: string[]; code: string[] } | null>>();
  const load = async (rel: string, jsx: boolean) => {
    try {
      const text = await readProjectText(workspacePath, rel);
      if (text === null || text.length > MAX_MASKED_FILE_BYTES) return null;
      return { raw: text.split('\n'), code: maskNonCode(text, { jsx }).split('\n') };
    } catch {
      return null;
    }
  };
  return async (entry) => {
    const ext = path.extname(entry.file).toLowerCase();
    if (!SCRIPT_EXTENSIONS.has(ext)) return entry.content;
    const jsx = JSX_EXTENSIONS.has(ext);
    let file = files.get(entry.file);
    if (!file) {
      file = load(entry.file, jsx);
      files.set(entry.file, file);
    }
    const loaded = await file;
    const at = entry.line - 1;
    if (loaded && loaded.raw[at] === entry.content) return loaded.code[at] ?? entry.content;
    return maskNonCode(entry.content, { jsx });
  };
}

/** Throws when what a run's worktree changed cannot be read: that is no pass. */
export async function auditWorktreeSlop(params: {
  runId: string;
  workspacePath: string;
  /**
   * A commit whose lines the run brought in by merging it rather than wrote (origin's tip core
   * recorded for the pull's own ticket): lines it holds as they are are not audited.
   */
  upstream?: string;
}): Promise<SlopAuditReport> {
  const { runId, workspacePath } = params;
  const { files, addedLines } = await collectDiffAddedLines(workspacePath, params.upstream);
  const codeOf = scriptCodeReader(workspacePath);
  const issues: SlopIssue[] = [];
  let issueSeq = 1;

  // Each kind has a limit of its own: a secret is found however much else there is to say.
  const full = { secrets: 0, others: 0 };
  const pushIssue = (item: Omit<SlopIssue, 'id'>) => {
    const kind = item.category === 'secret_leak' ? 'secrets' : 'others';
    if (++full[kind] > 40) return;
    issues.push({
      id: `slop-${issueSeq++}`,
      ...item,
    });
  };

  // 0. Pre-Commit Secret Guard: Forbidden secret files (.env, .env.local, *.pem, *.key, credentials.json)
  for (const relFile of files) {
    if (isForbiddenSecretFile(relFile)) {
      pushIssue({
        category: 'secret_leak',
        severity: 'error',
        file: relFile,
        line: 1,
        snippet: `${relFile} (forbidden credential/env file)`,
        message: `Secret Guard: Forbidden credential or environment file \`${relFile}\` present in workspace diff.`,
        fixHint: `Delete or untrack \`${relFile}\`, add it to \`.gitignore\`, and commit only safe placeholders in \`.env.example\`.`,
      });
    }
  }

  for (const entry of addedLines) {
    const trimmed = entry.content.trim();
    if (!trimmed) continue;

    // 0b. Pre-Commit Secret Guard: Hardcoded API keys, tokens, private keys, or credentials
    const secretHit = detectSecretLeakInLine(entry.file, entry.content);
    if (secretHit) {
      pushIssue({
        category: 'secret_leak',
        severity: 'error',
        file: entry.file,
        line: entry.line,
        snippet: secretHit.redactedSnippet,
        message: secretHit.message,
        fixHint: secretHit.fixHint,
      });
      continue;
    }

    if (!isCodeHygieneFile(entry.file)) continue;

    const ext = path.extname(entry.file).toLowerCase();
    const isTsOrJs = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
    const isUiFile = ['.tsx', '.jsx', '.css', '.scss', '.html', '.vue', '.svelte'].includes(ext);
    const inTest = isTestFile(entry.file);
    // The checks below read code and comments only: a token inside a string, a template literal or
    // JSX text (UI copy, a message) is no finding.
    const code = (await codeOf(entry)).trim();

    // 1. Type evasion (: any, as any, @ts-ignore, @ts-expect-error, eslint-disable)
    if (isTsOrJs && !inTest) {
      if (/(?::\s*any\b|\bas\s+any\b|<any>)/.test(code) && !code.startsWith('//')) {
        pushIssue({
          category: 'type_evasion',
          severity: 'error',
          file: entry.file,
          line: entry.line,
          snippet: trimmed.slice(0, 140),
          message: 'Type safety bypassed with `any`.',
          fixHint:
            'Replace `any` with an explicit interface, generic type, `unknown` + type guard, or Zod schema.',
        });
      } else if (/@ts-ignore\b|@ts-nocheck\b|eslint-disable/.test(code)) {
        pushIssue({
          category: 'type_evasion',
          severity: 'error',
          file: entry.file,
          line: entry.line,
          snippet: trimmed.slice(0, 140),
          message: 'Compiler or linter check suppressed via directive.',
          fixHint: 'Remove `@ts-ignore` / `eslint-disable` and fix the underlying type or lint mismatch.',
        });
      }
    }

    // 2. Unfinished stubs / TODO / FIXME / placeholder comments
    if (
      /(?:\/\/|\/\*|#)\s*(?:TODO|FIXME|HACK|PLACEHOLDER|XXX)\b/i.test(code) ||
      /\/\/\s*(?:implement later|rest of (?:code|implementation)|add implementation here)/i.test(code) ||
      /throw new Error\(['"`]not implemented/i.test(trimmed)
    ) {
      pushIssue({
        category: 'unfinished_stub',
        severity: 'error',
        file: entry.file,
        line: entry.line,
        snippet: trimmed.slice(0, 140),
        message: 'Unfinished placeholder or TODO/FIXME stub left in code.',
        fixHint: 'Implement the complete logic now and remove all TODO/placeholder markers.',
      });
    }

    // 3. Skipped tests (.skip, xit, xdescribe, test.todo)
    if (inTest && /\b(?:it|test|describe)\.(?:skip|todo)\s*\(|\b(?:xit|xtest|xdescribe)\s*\(/.test(code)) {
      pushIssue({
        category: 'skipped_test',
        severity: 'error',
        file: entry.file,
        line: entry.line,
        snippet: trimmed.slice(0, 140),
        message: 'Skipped or unimplemented test committed.',
        fixHint: 'Enable the test and assert real behavior instead of skipping it.',
      });
    }

    // 4. Leftover debug statements (console.log / debugger) in non-test code
    if (isTsOrJs && !inTest && !entry.file.includes('cli') && !entry.file.includes(' bin/')) {
      if (/\bdebugger\b/.test(code) && !code.startsWith('//')) {
        pushIssue({
          category: 'debug_leftover',
          severity: 'error',
          file: entry.file,
          line: entry.line,
          snippet: trimmed.slice(0, 140),
          message: 'Leftover `debugger` statement in production code.',
          fixHint: 'Remove the `debugger` statement.',
        });
      } else if (/\bconsole\.log\s*\(/.test(code) && !code.startsWith('//')) {
        pushIssue({
          category: 'debug_leftover',
          severity: 'warning',
          file: entry.file,
          line: entry.line,
          snippet: trimmed.slice(0, 140),
          message: 'Leftover `console.log(...)` statement in source module.',
          fixHint: 'Remove debug `console.log` calls or use structured application state/logging.',
        });
      }
    }

    // 5. Vibe-coding UI clichés (cookie-cutter AI indigo/purple/pink gradients)
    if (isUiFile) {
      if (
        /linear-gradient\([^)]*(?:#6366f1|#8b5cf6|#a855f7|#ec4899|rgba\(99,\s*102,\s*241|rgba\(139,\s*92,\s*246)/i.test(
          trimmed,
        ) ||
        /\bfrom-(?:indigo|purple|violet)-(?:500|600)\s+(?:via-[a-z0-9-]+\s+)?to-(?:pink|purple|fuchsia)-(?:500|600)\b/.test(
          trimmed,
        )
      ) {
        pushIssue({
          category: 'vibe_ui_cliche',
          severity: 'warning',
          file: entry.file,
          line: entry.line,
          snippet: trimmed.slice(0, 140),
          message: 'Generic AI purple/indigo-to-pink gradient cliché detected.',
          fixHint:
            'Replace generic AI gradients with intentional project design tokens (`var(--...)`) and cohesive surface hierarchy.',
        });
      }
    }

    // 6. Decorative ASCII banner bloat
    if (/^\/\/\s*[=*-]{18,}\s*$/.test(trimmed)) {
      pushIssue({
        category: 'comment_bloat',
        severity: 'warning',
        file: entry.file,
        line: entry.line,
        snippet: trimmed.slice(0, 140),
        message: 'Decorative ASCII banner comment adds visual noise.',
        fixHint: 'Use concise section comments or modular files instead of ASCII art dividers.',
      });
    }
  }

  // 7. Check modified files for monolithic file bloat (> 600 lines)
  for (const relFile of files) {
    if (isTestFile(relFile) || !isCodeHygieneFile(relFile)) continue;
    const absFile = path.join(workspacePath, relFile);
    if (!existsSync(absFile)) continue;
    try {
      const content = await readProjectText(workspacePath, relFile);
      if (content === null) continue;
      const lineCount = content.split('\n').length;
      if (lineCount > 600) {
        pushIssue({
          category: 'file_bloat',
          severity: 'warning',
          file: relFile,
          line: lineCount,
          snippet: `${relFile} (${lineCount} lines)`,
          message: `Monolithic file bloat: \`${relFile}\` has grown to ${lineCount} lines.`,
          fixHint:
            'Keep modules focused (< 450 lines) by extracting cohesive sub-components or domain helpers.',
        });
      }
    } catch {
      // ignore unreadable file
    }
  }

  // First, as a request and a page show only the beginning.
  issues.sort((a, b) => Number(b.category === 'secret_leak') - Number(a.category === 'secret_leak'));
  const secretLeakCount = issues.filter((i) => i.category === 'secret_leak').length;
  const secretGuardPassed = secretLeakCount === 0;
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const rawScore = 100 - secretLeakCount * 20 - errorCount * 15 - warningCount * 5;
  const score = Math.max(0, Math.min(100, rawScore));
  const grade = computeGrade(score);
  const passed = secretGuardPassed && errorCount === 0 && score >= 75;

  const autoFixPrompt =
    issues.length > 0
      ? [
          secretLeakCount > 0
            ? `🚨 [PRE-COMMIT SECRET & CREDENTIAL GUARD BLOCK — ${secretLeakCount} SECRET LEAK(S) DETECTED]`
            : `[Anti-AI-Slop & Code Hygiene Gate — Score ${score}/100 (Grade ${grade})]`,
          `Our automated pre-commit security & hygiene scanner detected ${errorCount} error(s) (${secretLeakCount} secret leak(s)) and ${warningCount} warning(s) in your changes:`,
          '',
          ...issues
            .slice(0, 15)
            .map(
              (iss, idx) =>
                `${idx + 1}. [${iss.severity.toUpperCase()} · ${iss.category}] \`${iss.file}:${iss.line}\` — ${iss.message}\n   Snippet: \`${iss.snippet}\`\n   Fix: ${iss.fixHint}`,
            ),
          '',
          secretLeakCount > 0
            ? 'CRITICAL: Immediately remove all hardcoded secrets/tokens/keys and any tracked `.env` or private key files. Move configuration to `process.env.<NAME>`, document safe placeholders in `.env.example`, and ensure `.env` is listed in `.gitignore` before finishing.'
            : 'Please clean up every item listed above, verify the project still builds and passes tests cleanly, and do not leave any new TODOs, `any` casts, or debug leftovers.',
          // A leaked secret is never the agent's to wave through.
          ...(secretLeakCount > 0 ? [] : [FALSE_POSITIVE_NOTE]),
        ].join('\n')
      : null;

  const report: SlopAuditReport = SlopAuditReport.parse({
    runId,
    workspacePath,
    score,
    grade,
    passed,
    secretLeakCount,
    secretGuardPassed,
    filesAudited: files.length,
    addedLinesAudited: addedLines.length,
    errorCount,
    warningCount,
    issues,
    autoFixPrompt,
    auditedAt: new Date().toISOString(),
  });

  return report;
}

export function selectRivalCriticAgent(
  authorAgent: string,
  settings: FactorySettings,
  preferredReviewer?: AgentId,
): { reviewerAgent: AgentId; reviewerModel: AgentModelId } {
  if (preferredReviewer) {
    return {
      reviewerAgent: preferredReviewer,
      reviewerModel: selectProviderModelByRank(preferredReviewer, 4),
    };
  }

  const candidates: AgentId[] = ['antigravity', 'claude', 'codex', 'copilot'];
  // A sign-in with a warning most likely fails; an API key works.
  const keyConfigured: Partial<Record<AgentId, boolean>> = {
    claude: settings.anthropicKeyConfigured,
    codex: settings.openaiKeyConfigured,
  };
  const doubtful = (candidate: AgentId) =>
    Boolean(settings.providerAuth?.[candidate]?.warning) && !keyConfigured[candidate];
  // Prefer a logged-in rival that can actually review non-interactively.
  for (const candidate of candidates) {
    if (candidate === authorAgent || !supportsRivalReview(candidate) || doubtful(candidate)) continue;
    if (settings.providerAuth?.[candidate]?.authenticated) {
      return { reviewerAgent: candidate, reviewerModel: selectProviderModelByRank(candidate, 4) };
    }
  }
  for (const candidate of candidates) {
    if (candidate === authorAgent || doubtful(candidate)) continue;
    const isEnabled = settings.enabledProviders.includes(candidate);
    const isAuth = Boolean(settings.providerAuth?.[candidate]?.authenticated);
    if (isEnabled || isAuth) {
      return {
        reviewerAgent: candidate,
        reviewerModel: selectProviderModelByRank(candidate, 4),
      };
    }
  }

  // No rival: the author reviews itself, which the critic reads as "no other provider". A run on an
  // agent that is gone (Gemini CLI) has no CLI to review with, so Claude is tried; a failed review
  // leaves the deterministic audit, as for any rival that cannot run.
  const self = isKnownAgent(authorAgent) ? authorAgent : 'claude';
  return { reviewerAgent: self, reviewerModel: selectProviderModelByRank(self, 4) };
}

export async function getSavedCrossCriticResult(
  workspacePath: string,
  runId: string,
): Promise<CrossCriticResult | null> {
  try {
    const raw = await readProjectText(workspacePath, `.emberline/cross-critic-${runId}.json`);
    if (raw === null) return null;
    return CrossCriticResult.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function runCrossProviderCritic(params: {
  run: Run;
  ticketTitle?: string | null;
  ticketBody?: string | null;
  workspacePath: string;
  settings: FactorySettings;
  preferredReviewer?: AgentId;
  /** Set for a project that uses only local models: nobody else reviews its runs. */
  local: LocalReviewer | null;
}): Promise<CrossCriticResult> {
  const { run, workspacePath, settings, preferredReviewer, local } = params;
  const authorAgent = run.agent || 'claude';
  const { reviewerAgent, reviewerModel } = local
    ? { reviewerAgent: 'opencode' as const, reviewerModel: 'auto' }
    : selectRivalCriticAgent(authorAgent, settings, preferredReviewer);

  // Changes the audit cannot read hold the run elsewhere (slopGate); the reviewer still looks.
  let unread: unknown;
  const slopReport = await auditWorktreeSlop({ runId: run.id, workspacePath }).catch((error: unknown) => {
    unread = error;
    return null;
  });
  const auditPassed = slopReport?.passed ?? true;

  const auditIssues = (slopReport?.issues ?? []).map((iss) => ({
    severity: iss.severity === 'error' ? ('critical' as const) : ('warning' as const),
    category: iss.category,
    file: `${iss.file}:${iss.line}`,
    description: `${iss.message} (\`${iss.snippet}\`)`,
    fixRecommendation: iss.fixHint,
  }));

  // The rival CLI reviews the diff read-only in the runner. Without a usable rival (author reviewing
  // itself, CLI missing or not logged in, timeout) only the deterministic audit counts, and the
  // summary says so.
  const review = () =>
    withReviewDiff(workspacePath, async (diff, copies) => {
      const prompt = buildRivalPrompt({
        authorAgent,
        ticketTitle: params.ticketTitle,
        ticketBody: params.ticketBody,
        diff,
        language: settings.language ?? 'en',
      });
      return local
        ? local(workspacePath, prompt)
        : runRivalReview({ reviewer: reviewerAgent, model: reviewerModel, workspacePath, prompt, copies });
    });
  const rival =
    !local && reviewerAgent === authorAgent
      ? ({ ok: false, reason: 'no other provider is available' } as const)
      : await review();
  const reviewer = local
    ? ('model' in rival && rival.model) || 'a local model'
    : `${reviewerAgent} (${reviewerModel})`;

  const auditSummary = !slopReport
    ? 'The deterministic audit could not read the changes.'
    : slopReport.passed
      ? `Deterministic audit passed (Grade ${slopReport.grade}, ${slopReport.score}/100, ${slopReport.filesAudited} file(s)).`
      : `Deterministic audit flagged ${slopReport.errorCount} blocking error(s) and ${slopReport.warningCount} warning(s) (Grade ${slopReport.grade}, ${slopReport.score}/100).`;

  let verdict: 'PASS' | 'NEEDS_FIX';
  let score: number;
  let summary: string;
  let criticIssues: CrossCriticIssue[];
  let header: string;
  let reviewFailed: string | undefined;
  if (rival.ok) {
    verdict = rival.review.verdict === 'NEEDS_FIX' || !auditPassed ? 'NEEDS_FIX' : 'PASS';
    score = rival.review.score;
    summary = `${reviewer} review: ${rival.review.summary} ${auditSummary}`;
    criticIssues = [...rival.review.issues, ...auditIssues];
    header = local
      ? `[Review by ${reviewer} on your own server]`
      : `[Cross-Provider Review · ${reviewerAgent.toUpperCase()} (${reviewerModel}) -> ${authorAgent.toUpperCase()}]`;
  } else {
    // One that is signed in and can review should have: an agent that never could leaves the audit alone.
    if (
      local ||
      (reviewerAgent !== authorAgent &&
        supportsRivalReview(reviewerAgent) &&
        settings.providerAuth?.[reviewerAgent]?.authenticated)
    )
      reviewFailed = rival.reason;
    if (!slopReport) throw unread;
    verdict = slopReport.passed ? 'PASS' : 'NEEDS_FIX';
    score = slopReport.score;
    summary = `${auditSummary} Rival review by ${local ? reviewer : reviewerAgent} did not run: ${rival.reason}.`;
    criticIssues = auditIssues;
    header = `[Code Audit · deterministic checks -> ${authorAgent.toUpperCase()}]`;
  }

  const followUpPrompt =
    verdict === 'NEEDS_FIX' || criticIssues.some((c) => c.severity !== 'nit')
      ? [
          header,
          summary,
          '',
          ...criticIssues
            .slice(0, 15)
            .map(
              (c, i) =>
                `${i + 1}. [${c.severity.toUpperCase()} · ${c.category}] ${c.file ? `\`${c.file}\` — ` : ''}${c.description}\n   Recommendation: ${c.fixRecommendation}`,
            ),
          '',
          'Please resolve each critic finding above and verify the build and tests pass.',
          FALSE_POSITIVE_NOTE,
        ].join('\n')
      : null;

  const result = CrossCriticResult.parse({
    runId: run.id,
    authorAgent,
    reviewerAgent,
    reviewerModel,
    verdict,
    score,
    summary,
    issues: criticIssues,
    followUpPrompt,
    reviewSource: rival.ok ? 'rival' : 'deterministic',
    ...(reviewFailed ? { reviewFailed } : {}),
    reviewedAt: new Date().toISOString(),
  });

  try {
    await writeProjectText(
      workspacePath,
      `.emberline/cross-critic-${run.id}.json`,
      JSON.stringify(result, null, 2),
    );
  } catch {
    // non-fatal
  }

  return result;
}

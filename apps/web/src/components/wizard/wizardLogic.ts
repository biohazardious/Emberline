/** Pure state, validation and request bodies of the project wizard (no React). */
import {
  type AdoptProjectBody,
  type AdoptWriteFile,
  type CreateProjectBody,
  CreateProjectBody as CreateProjectBodySchema,
  findOption,
  getDimension,
  getPreset,
  getProjectType,
  GitBranchName,
  type PresetDef,
  type ProjectChoices,
  type ProjectDetectResponse,
  type ProjectGateKey,
  ProjectGateOverrides,
  type ProjectPreviewBody,
  type ProjectTypeId,
  presetsForType,
  PROJECT_CONFLICT,
  type SshKeyChoice,
  type SshKeyResponse,
  STACK_DIMENSION_IDS,
  STACK_DIMENSIONS,
  StackChoice,
  type StackDimensionId,
  VERSION_POLICIES,
  VISION_MIN_LENGTH,
  visionRequired,
  type WorkspaceFolder,
} from '@emberline/protocol';
import type { GateChoice } from '../../projectSettings';
import { isSshAddress } from '../../sshKeys';
import {
  encodeMaterials,
  filesToAddAgain,
  materialInfos,
  parseReferenceUrls,
  type WizardMaterial,
} from './materials';
import { t, tc } from '../../i18n';

export type WizardSource = 'preset' | 'blank' | 'import_url' | 'import_folder';
export type StepId = 'start' | 'type' | 'repo' | 'import' | 'stack' | 'factory' | 'summary';

/** Files adopt can add, in the order it writes them. */
export const ADOPT_FILES: readonly AdoptWriteFile[] = ['projectMd', 'claudeMd', 'worktreeYml'];

export interface WizardState {
  step: StepId;
  /** Index (in `stepsFor(source)`) of the furthest step reached; the rail goes forward up to it. */
  furthest: number;
  source: WizardSource | null;
  name: string;
  /** Server message for the name (e.g. a 409 duplicate); cleared when the name changes. */
  nameError: string | null;
  appType: ProjectTypeId | null;
  presetId: string | null;
  vision: string;
  referenceDocs: string;
  /** Reference files in memory; never in the draft. */
  materials: WizardMaterial[];
  /** Links, one per line with an optional note (kept in the draft). */
  referenceUrlsText: string;
  /** Core's refusal of a file (e.g. a type mismatch), shown next to the area. */
  materialsError: string | null;
  /** A refusal of the links, shown next to the links field. */
  linksError: string | null;
  /** File names from a restored draft; the area asks to add them again. */
  materialsNotKept: string[];
  choices: ProjectChoices;
  /** Dimensions the person changed; type and preset changes keep them. */
  dirty: StackDimensionId[];
  defaultBranch: string;
  versionPolicy: string;
  gates: ProjectGateOverrides;
  startFactory: boolean;
  repoUrl: string;
  /**
   * An ssh address's key: Emberline's shared key, or one made for this project (a deploy key; the
   * clone then waits until it is on the forge). Not kept in the draft.
   */
  sshKeyChoice: SshKeyChoice;
  folder: string;
  /** The project an import registered (clone or folder); the steps before it are locked. */
  importProjectId: string | null;
  detect: ProjectDetectResponse | null;
  write: AdoptWriteFile[];
  approveWorktreeYml: boolean;
}

type TextField =
  | 'name'
  | 'vision'
  | 'referenceDocs'
  | 'referenceUrlsText'
  | 'defaultBranch'
  | 'versionPolicy'
  | 'repoUrl'
  | 'folder';

export type WizardAction =
  | { type: 'source'; source: WizardSource }
  | { type: 'field'; field: TextField; value: string }
  | { type: 'field'; field: 'startFactory'; value: boolean }
  | { type: 'appType'; appType: ProjectTypeId }
  | { type: 'preset'; presetId: string }
  | { type: 'choice'; dimension: StackDimensionId; value: StackChoice }
  | { type: 'gate'; key: ProjectGateKey; choice: GateChoice }
  | { type: 'go'; step: StepId }
  | { type: 'nameError'; message: string | null }
  | { type: 'materialsAdded'; materials: WizardMaterial[] }
  | { type: 'materialRemoved'; id: string }
  | { type: 'materialsError'; message: string | null; field?: 'files' | 'links' }
  | { type: 'materialsNotKeptDismissed' }
  | { type: 'sshKeyChoice'; choice: SshKeyChoice }
  | { type: 'importCreated'; projectId: string }
  | { type: 'importCancelled' }
  | { type: 'detected'; detect: ProjectDetectResponse }
  | { type: 'write'; file: AdoptWriteFile; on: boolean }
  | { type: 'approveWorktreeYml'; on: boolean }
  | { type: 'restore'; draft: WizardDraft }
  | { type: 'reset' };

export function initialWizardState(): WizardState {
  return {
    step: 'start',
    furthest: 0,
    source: 'preset',
    name: '',
    nameError: null,
    appType: null,
    presetId: null,
    vision: '',
    referenceDocs: '',
    materials: [],
    referenceUrlsText: '',
    materialsError: null,
    linksError: null,
    materialsNotKept: [],
    choices: {},
    dirty: [],
    defaultBranch: 'main',
    versionPolicy: VERSION_POLICIES[0]!.id,
    gates: {},
    startFactory: true,
    repoUrl: '',
    sshKeyChoice: 'shared',
    folder: '',
    importProjectId: null,
    detect: null,
    write: [],
    approveWorktreeYml: false,
  };
}

export const isImport = (source: WizardSource | null): source is 'import_url' | 'import_folder' =>
  source === 'import_url' || source === 'import_folder';

export function stepsFor(source: WizardSource | null): StepId[] {
  return isImport(source)
    ? ['start', 'repo', 'import', 'stack', 'factory', 'summary']
    : ['start', 'type', 'stack', 'factory', 'summary'];
}

export function stepLabel(step: StepId, source: WizardSource | null): string {
  switch (step) {
    case 'start':
      return tc('step', 'Start');
    case 'type':
      return t('Type and preset');
    case 'repo':
      return source === 'import_folder' ? t('Folder') : t('Repository');
    case 'import':
      return source === 'import_folder' ? t('Inspect') : t('Clone');
    case 'stack':
      return t('Stack');
    case 'factory':
      return t('Factory');
    case 'summary':
      return t('Summary');
  }
}

// --- validation -------------------------------------------------------------

/** Why a project name is not accepted, or null. Mirrors the API (1-80 chars, a letter or digit for the slug). */
export function nameProblem(name: string): string | null {
  const v = name.trim();
  if (!v) return t('Enter a project name.');
  if (v.length > 80) return t('Use at most 80 characters for the name.');
  if (!/[\p{L}\p{N}]/u.test(v)) return t('The name needs at least one letter or digit.');
  return null;
}

export function urlProblem(url: string): string | null {
  if (!url.trim()) return t('Enter the repository URL.');
  const ok = CreateProjectBodySchema.safeParse({ name: 'x', source: 'import_url', repoUrl: url }).success;
  return ok ? null : t('Use an https://, ssh:// or git@ repository URL.');
}

export function branchProblem(branch: string): string | null {
  return GitBranchName.safeParse(branch).success
    ? null
    : t('Enter a valid branch name (letters, digits, ".", "_", "/", "-").');
}

/** An Other choice must be one line of 1-200 characters; option ids, none and agent always pass. */
export function choiceProblem(choice: StackChoice | undefined): string | null {
  if (choice === undefined || typeof choice === 'string') return null;
  return StackChoice.safeParse({ other: choice.other }).success
    ? null
    : t('Describe it in one line (1-200 characters).');
}

/**
 * New projects on Auto (or with three or more primary dimensions left to the agent) need a vision
 * the agent can decide from. Imports never do: the code is the input there.
 */
export function visionProblem(
  s: Pick<WizardState, 'source' | 'presetId' | 'choices' | 'vision'>,
): string | null {
  if (isImport(s.source) || !visionRequired(s.presetId, s.choices)) return null;
  return s.vision.trim().length >= VISION_MIN_LENGTH
    ? null
    : t(
        'Describe the vision in at least {VISION_MIN_LENGTH} characters: the agent picks the stack from it.',
        { VISION_MIN_LENGTH },
      );
}

/** The first thing keeping `step` from being valid, or null when it is. */
export function stepProblem(s: WizardState, step: StepId): string | null {
  switch (step) {
    case 'start':
      return s.source ? null : t('Choose how to start.');
    case 'type': {
      const n = nameProblem(s.name);
      if (n) return n;
      if (!s.appType) return t('Choose a project type.');
      const preset = s.presetId ? getPreset(s.presetId) : undefined;
      if (!preset || preset.type !== s.appType) return t('Choose a preset for this type.');
      return visionProblem(s) ?? parseReferenceUrls(s.referenceUrlsText).problems[0] ?? null;
    }
    case 'repo':
      // In the order the step shows its fields.
      if (s.source === 'import_folder') return s.folder ? nameProblem(s.name) : t('Pick a folder.');
      return (
        urlProblem(s.repoUrl) ??
        nameProblem(s.name) ??
        (s.defaultBranch.trim() ? branchProblem(s.defaultBranch) : null)
      );
    case 'import':
      return s.detect ? null : t('Wait for the repository to be inspected.');
    case 'stack': {
      for (const id of STACK_DIMENSION_IDS) {
        const p = choiceProblem(s.choices[id]);
        if (p) return `${getDimension(id)?.label ?? id}: ${p}`;
      }
      if (isImport(s.source)) return null;
      if (visionProblem(s)) {
        return t(
          'With this many choices left to the agent, the vision needs at least {VISION_MIN_LENGTH} characters: add it on the Type step.',
          { VISION_MIN_LENGTH },
        );
      }
      return branchProblem(s.defaultBranch);
    }
    case 'factory':
      return isImport(s.source) && s.startFactory && !s.vision.trim()
        ? t('Describe the vision to start the factory, or choose "Create only".')
        : null;
    case 'summary':
      return null;
  }
}

export const isStepValid = (s: WizardState, step: StepId) => stepProblem(s, step) === null;

/** Import steps that no longer apply once the project exists (or detection ran). */
export function isStepLocked(s: WizardState, step: StepId): boolean {
  if (!isImport(s.source) || s.importProjectId === null) return false;
  if (step === 'start' || step === 'repo') return true;
  return step === 'import' && s.detect !== null;
}

/** The rail: back freely, forward only up to the furthest step reached while every step before it is valid. */
export function canVisit(s: WizardState, step: StepId): boolean {
  const steps = stepsFor(s.source);
  const target = steps.indexOf(step);
  if (target < 0 || isStepLocked(s, step)) return false;
  if (target <= steps.indexOf(s.step)) return true;
  if (target > s.furthest) return false;
  return steps.slice(0, target).every((x) => isStepLocked(s, x) || isStepValid(s, x));
}

export function previousStep(s: WizardState): StepId | null {
  const steps = stepsFor(s.source);
  for (let i = steps.indexOf(s.step) - 1; i >= 0; i--) {
    if (!isStepLocked(s, steps[i]!)) return steps[i]!;
  }
  return null;
}

export function nextStep(s: WizardState): StepId | null {
  const steps = stepsFor(s.source);
  return steps[steps.indexOf(s.step) + 1] ?? null;
}

// --- choices ----------------------------------------------------------------

/** A dimension's value is usable for a type: none/agent/Other always, an option id only where it applies. */
function fitsType(dimension: StackDimensionId, choice: StackChoice, type: ProjectTypeId): boolean {
  if (typeof choice !== 'string' || choice === 'none' || choice === 'agent') return true;
  return findOption(dimension, choice)?.types.includes(type) ?? false;
}

/** Every dimension of a preset; one it leaves open is "let the agent decide", so all choices are explicit. */
export function presetChoices(preset: PresetDef): ProjectChoices {
  const out: ProjectChoices = {};
  for (const id of STACK_DIMENSION_IDS) out[id] = preset.choices[id] ?? 'agent';
  return out;
}

/**
 * New defaults (a type or preset change) over the current choices: dimensions the person changed
 * stay while they fit the type; the rest take the defaults.
 */
export function mergeDefaults(
  current: ProjectChoices,
  dirty: readonly StackDimensionId[],
  defaults: ProjectChoices,
  type: ProjectTypeId,
): { choices: ProjectChoices; dirty: StackDimensionId[] } {
  const choices: ProjectChoices = {};
  const keep: StackDimensionId[] = [];
  for (const id of STACK_DIMENSION_IDS) {
    const mine = current[id];
    if (dirty.includes(id) && mine !== undefined && fitsType(id, mine, type)) {
      choices[id] = mine;
      keep.push(id);
    } else if (defaults[id] !== undefined) {
      choices[id] = defaults[id];
    }
  }
  return { choices, dirty: keep };
}

/** Detection's choices for its type: unknown or foreign option ids and gaps become "agent". */
function detectedChoices(detect: ProjectDetectResponse, type: ProjectTypeId): ProjectChoices {
  const out: ProjectChoices = {};
  for (const id of STACK_DIMENSION_IDS) {
    const v = detect.detected.choices[id];
    out[id] = v !== undefined && fitsType(id, v, type) ? v : 'agent';
  }
  return out;
}

/** Files adopt may write: missing in the repository and with a suggestion. */
export function writableFiles(detect: ProjectDetectResponse | null): AdoptWriteFile[] {
  if (!detect) return [];
  return ADOPT_FILES.filter((f) => !detect.detected.files[f] && detect.suggestions[f] !== undefined);
}

/** A writable file the repository's .gitignore ignores: writing it would force it into the repository. */
export function ignoredFile(detect: ProjectDetectResponse | null, file: AdoptWriteFile): boolean {
  return detect?.detected.ignored?.[file] === true;
}

/** The files adopt starts with ticked: the writable ones the repository does not ignore. */
export function initiallyTickedFiles(detect: ProjectDetectResponse | null): AdoptWriteFile[] {
  return writableFiles(detect).filter((f) => !ignoredFile(detect, f));
}

/** The repository's own worktree.yml can be approved: committed in HEAD, readable and schema-valid. */
export function canApproveRepoWorktreeYml(detect: ProjectDetectResponse | null): boolean {
  const own = detect?.detected.worktreeYml;
  return Boolean(own && own.content !== null && own.sha256 && own.errors.length === 0 && !own.notCommitted);
}

/**
 * What the import summary says about the worktree.yml that becomes approved on import: its setup
 * commands run in every new run worktree, and an install there may run the repository's own
 * install scripts. Null when no worktree.yml gets approved.
 */
export function worktreeYmlImportNote(
  state: Pick<WizardState, 'detect' | 'write' | 'approveWorktreeYml'>,
): string | null {
  const scripts = t(
    "Its setup commands run in every new run worktree, and an install there may run the repository's own install scripts (package lifecycle scripts, setup.py and the like).",
  );
  if (state.write.includes('worktreeYml') && writableFiles(state.detect).includes('worktreeYml')) {
    return t('The generated .emberline/worktree.yml is approved when you import. {scripts}', { scripts });
  }
  if (state.approveWorktreeYml && canApproveRepoWorktreeYml(state.detect)) {
    return t("The repository's .emberline/worktree.yml is approved when you import. {scripts}", { scripts });
  }
  return null;
}

/** The line under a Stack row's control: what the selected choice is best for. */
export function choiceHint(dimension: StackDimensionId, choice: StackChoice | undefined): string {
  if (choice === undefined || choice === 'agent') return t('The Bootstrap agent decides from your vision.');
  if (choice === 'none') return t("This project won't have one.");
  if (typeof choice !== 'string') return t('Your own choice: the agent sets it up as you describe it.');
  return t(findOption(dimension, choice)?.bestFor ?? '');
}

/**
 * The summary's line of technologies. An import names all that was found, its language first; a new
 * project the main ones the person chose.
 */
export function stackLine(choices: ProjectChoices, imported: boolean): string {
  const unsaid = [t('None'), t('Let the agent decide'), t('Not set')];
  const dimensions = imported
    ? [...STACK_DIMENSIONS].sort((a, b) => Number(b.id === 'language') - Number(a.id === 'language'))
    : STACK_DIMENSIONS.filter((d) => !d.advanced);
  const named = dimensions
    .map((d) => {
      const choice = choices[d.id];
      return imported && choice && typeof choice !== 'string'
        ? choice.other.trim()
        : choiceLabel(d.id, choice);
    })
    .filter((label) => label && !unsaid.includes(label));
  return named.length > 0 ? named.slice(0, imported ? 8 : 4).join(', ') : t('Agent decides stack');
}

/** The label of a choice for the summary. */
export function choiceLabel(dimension: StackDimensionId, choice: StackChoice | undefined): string {
  if (choice === undefined) return t('Not set');
  if (typeof choice !== 'string') return t('Other: {other}', { other: choice.other.trim() });
  if (choice === 'none') return t('None');
  if (choice === 'agent') return t('Let the agent decide');
  return t(findOption(dimension, choice)?.label ?? choice);
}

// --- names ------------------------------------------------------------------

/** "https://host/acme/shop.git" -> "shop"; also scp-style git@host:acme/shop. */
export function repoNameFromUrl(url: string): string {
  const last = url.trim().replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/i, '');
}

/**
 * A URL without credentials, for this browser's storage: better too much gone than a secret kept,
 * and `***` where it was cut, so a restored draft never shows another address as the one typed.
 * - `scheme://`: an ssh URL keeps only its user name, any other loses its user info; query and
 *   fragment (where a token may sit) go too. A password holding `/`, `?` or `#` ends what the URL
 *   parser reads as user info early (`https://u:2024/rest@host/…` reads as a port and a path): when a
 *   `:` comes before the first `/`, `?` or `#` (for http(s) also `\`), or a `\` ends the user info
 *   and host as the parser reads them, and an `@` that a host (`[v6]` too) follows comes after it,
 *   everything up to that `@` goes (`https://***@host/…`). One the parser cannot read
 *   loses everything from `//` to its last `@`, and from `?` or `#` on.
 * - scp-like (`user:secret@host:path`): everything from the first `:` to the last `@` goes, so
 *   `user:secret@host:path` becomes `user:***@host:path`. `git@host:path` has no `:` before its `@`
 *   and stays as it is; an address with a `:` and a later `@` that holds no secret
 *   (`gitea:team/app@v2.git`) is cut too.
 */
export function stripUrlCredentials(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const schemeEnd = url.indexOf('://') + 3;
    // For http(s) the parser ends the user info and host at a `\` too; git sends it as part of the
    // user info (`https://u:2024\S3CRET@host/…`).
    const special = /^(?:https?|wss?|ftp|file):/i.test(url);
    const authorityEnd = schemeEnd + url.slice(schemeEnd).search(special ? /[/\\?#]|$/ : /[/?#]|$/);
    if (url.slice(schemeEnd, authorityEnd).includes(':') || url[authorityEnd] === '\\') {
      const startsHost = /[^\s@/:'"`\u2018-\u201f\u00ab\u00bb\u2039\u203a\uff02\uff07]/y;
      for (let at = url.lastIndexOf('@'); at >= authorityEnd; at = url.lastIndexOf('@', at - 1)) {
        startsHost.lastIndex = at + 1;
        if (startsHost.test(url))
          return `${url.slice(0, schemeEnd)}***${url.slice(at)}`.replace(/[?#][^]*$/, '');
      }
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^]*@/i, '$1***@').replace(/[?#][^]*$/, '');
    }
    const ssh = parsed.protocol.toLowerCase() === 'ssh:';
    if (!parsed.password && !(parsed.username && !ssh) && !parsed.search && !parsed.hash) return url;
    parsed.password = '';
    if (!ssh) parsed.username = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  }
  const colon = url.indexOf(':');
  const at = url.lastIndexOf('@');
  return colon >= 0 && colon < at ? `${url.slice(0, colon)}:***${url.slice(at)}` : url;
}

/** The chosen folder has no version history yet: its first version is saved before it is imported. */
export const needsFirstVersion = (s: WizardState, folders: readonly WorkspaceFolder[]) =>
  s.source === 'import_folder' && folders.some((f) => f.name === s.folder && !f.isGitRepo);

/** A 409 that belongs on the name field: the name's slug is taken or its directory already exists. */
export function isNameConflict(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { status, code } = err as { status?: unknown; code?: unknown };
  return status === 409 && (code === PROJECT_CONFLICT.nameTaken || code === PROJECT_CONFLICT.directoryExists);
}

/** The name follows the URL or folder until the person types their own. */
function followName(name: string, before: string, after: string): string {
  return name.trim() === '' || name === before ? after : name;
}

// --- reducer ----------------------------------------------------------------

function withPreset(s: WizardState, appType: ProjectTypeId, presetId: string | null): WizardState {
  const preset = presetId ? getPreset(presetId) : undefined;
  const merged = preset
    ? mergeDefaults(s.choices, s.dirty, presetChoices(preset), appType)
    : mergeDefaults(s.choices, s.dirty, {}, appType);
  return { ...s, appType, presetId: preset ? preset.id : null, ...merged };
}

function goTo(s: WizardState, step: StepId): WizardState {
  const steps = stepsFor(s.source);
  const target = steps.indexOf(step);
  const isNext = target === steps.indexOf(s.step) + 1 && isStepValid(s, s.step) && !isStepLocked(s, step);
  if (!canVisit(s, step) && !isNext) return s;
  return { ...s, step, furthest: Math.max(s.furthest, target) };
}

export function wizardReducer(s: WizardState, a: WizardAction): WizardState {
  switch (a.type) {
    case 'source': {
      if (s.importProjectId !== null || s.source === a.source) return s;
      // A URL import clones the repository's default branch unless one is typed; a new project starts on main.
      const defaultBranch =
        a.source === 'import_url'
          ? s.defaultBranch.trim() === 'main'
            ? ''
            : s.defaultBranch
          : s.defaultBranch.trim() || 'main';
      const next: WizardState = {
        ...s,
        source: a.source,
        furthest: 0,
        startFactory: !isImport(a.source),
        defaultBranch,
      };
      if (a.source === 'blank') return withPreset(next, 'custom', 'custom-blank');
      if (a.source === 'preset' && s.presetId === 'custom-blank')
        return { ...next, appType: null, presetId: null };
      return next;
    }
    case 'materialsAdded':
      return { ...s, materials: [...s.materials, ...a.materials], materialsError: null };
    case 'materialRemoved':
      return { ...s, materials: s.materials.filter((m) => m.id !== a.id), materialsError: null };
    case 'materialsError':
      return a.field === 'links' ? { ...s, linksError: a.message } : { ...s, materialsError: a.message };
    case 'materialsNotKeptDismissed':
      return { ...s, materialsNotKept: [] };
    case 'field': {
      if (a.field === 'startFactory') return { ...s, startFactory: a.value };
      if (a.field === 'name') return { ...s, name: a.value, nameError: null };
      if (a.field === 'referenceUrlsText') return { ...s, referenceUrlsText: a.value, linksError: null };
      if (a.field === 'repoUrl') {
        const name = followName(s.name, repoNameFromUrl(s.repoUrl), repoNameFromUrl(a.value));
        return { ...s, repoUrl: a.value, name, nameError: name === s.name ? s.nameError : null };
      }
      if (a.field === 'folder') {
        const name = followName(s.name, s.folder, a.value);
        return { ...s, folder: a.value, name, nameError: name === s.name ? s.nameError : null };
      }
      return { ...s, [a.field]: a.value };
    }
    case 'appType': {
      if (s.appType === a.appType) return s;
      const current = s.presetId ? getPreset(s.presetId) : undefined;
      const presetId = isImport(s.source)
        ? null
        : current?.type === a.appType
          ? current.id
          : (presetsForType(a.appType)[0]?.id ?? null);
      if (isImport(s.source) && s.detect) {
        return {
          ...s,
          appType: a.appType,
          ...mergeDefaults(s.choices, s.dirty, detectedChoices(s.detect, a.appType), a.appType),
        };
      }
      return withPreset(s, a.appType, presetId);
    }
    case 'preset': {
      const preset = getPreset(a.presetId);
      if (!preset || preset.id === s.presetId) return s;
      return withPreset(s, preset.type, preset.id);
    }
    case 'choice':
      return {
        ...s,
        choices: { ...s.choices, [a.dimension]: a.value },
        dirty: s.dirty.includes(a.dimension) ? s.dirty : [...s.dirty, a.dimension],
      };
    case 'gate': {
      const gates = { ...s.gates };
      if (a.choice === 'inherit') delete gates[a.key];
      else gates[a.key] = a.choice === 'on';
      return { ...s, gates };
    }
    case 'go':
      return goTo(s, a.step);
    case 'nameError':
      return { ...s, nameError: a.message };
    case 'sshKeyChoice':
      return s.importProjectId !== null ? s : { ...s, sshKeyChoice: a.choice };
    case 'importCreated': {
      if (!isImport(s.source)) return s;
      const steps = stepsFor(s.source);
      return {
        ...s,
        importProjectId: a.projectId,
        detect: null,
        step: 'import',
        furthest: steps.indexOf('import'),
      };
    }
    case 'importCancelled': {
      if (!isImport(s.source)) return s;
      return {
        ...s,
        importProjectId: null,
        detect: null,
        write: [],
        approveWorktreeYml: false,
        step: 'repo',
        furthest: 1,
      };
    }
    case 'detected': {
      if (!isImport(s.source)) return s;
      const appType = a.detect.detected.appType;
      const steps = stepsFor(s.source);
      return {
        ...s,
        detect: a.detect,
        appType,
        presetId: null,
        choices: detectedChoices(a.detect, appType),
        dirty: [],
        // A file the repository ignores starts unticked: ticking it is the person's explicit choice.
        write: initiallyTickedFiles(a.detect),
        approveWorktreeYml: false,
        step: 'stack',
        furthest: Math.max(s.furthest, steps.indexOf('stack')),
      };
    }
    case 'write': {
      if (a.on && !writableFiles(s.detect).includes(a.file)) return s;
      const write = ADOPT_FILES.filter((f) => (f === a.file ? a.on : s.write.includes(f)));
      return { ...s, write };
    }
    case 'approveWorktreeYml':
      if (a.on && !canApproveRepoWorktreeYml(s.detect)) return s;
      return { ...s, approveWorktreeYml: a.on };
    case 'restore':
      return restoreDraft(a.draft);
    case 'reset':
      return initialWizardState();
  }
}

// --- request bodies ---------------------------------------------------------

/** Choices as the API takes them: Other text trimmed. */
function cleanChoices(choices: ProjectChoices): ProjectChoices {
  const out: ProjectChoices = {};
  for (const id of STACK_DIMENSION_IDS) {
    const v = choices[id];
    if (v !== undefined) out[id] = typeof v === 'string' ? v : { other: v.other.trim() };
  }
  return out;
}

/** The status line of a failed clone: core's reason when it has one, else the exit code (never "exit 0"). */
export function cloneFailedText(exitCode: number | null, reason?: string): string {
  if (reason) return reason;
  return exitCode !== null && exitCode !== 0
    ? t('The clone failed (exit {exitCode}).', { exitCode })
    : t('The clone failed.');
}

/** Whether the Repository step's address is reached over ssh (so a key is chosen for it). */
export const repoIsSsh = (s: WizardState) =>
  s.source === 'import_url' && urlProblem(s.repoUrl) === null && isSshAddress(s.repoUrl);

/**
 * Why the Repository step cannot clone yet for want of a key: an ssh address with the shared key
 * chosen while Emberline has none (`shared` undefined: not read yet). Null otherwise.
 */
export function sshKeyStepProblem(s: WizardState, shared: SshKeyResponse | undefined): string | null {
  if (s.step !== 'repo' || !repoIsSsh(s) || s.sshKeyChoice !== 'shared') return null;
  if (shared === undefined) return t('Checking the SSH key…');
  return shared.key ? null : t('Create a shared key, or use a key for this project only.');
}

/** The footer while an import with its own key waits for it (instead of the inspection it has not reached). */
export function importWaitHint(s: WizardState, waitingForKey: boolean): string | null {
  return s.step === 'import' && waitingForKey
    ? t('Add the key to the repository, then select Clone now.')
    : null;
}

/** The Repository step's Next button: a clone, the project's own key first, or the folder. */
export function repoNextLabel(s: WizardState): string {
  if (s.source !== 'import_url') return t('Use this folder');
  return repoIsSsh(s) && s.sshKeyChoice === 'own' ? t('Create the key') : t('Clone');
}

/** `POST /api/projects` (and its preview) for the current source. */
export function buildCreateBody(s: WizardState): CreateProjectBody {
  const name = s.name.trim();
  if (s.source === 'import_url') {
    const branch = s.defaultBranch.trim();
    const repoUrl = s.repoUrl.trim();
    return {
      name,
      source: 'import_url',
      repoUrl,
      ...(branch ? { defaultBranch: branch } : {}),
      ...(s.sshKeyChoice === 'own' && isSshAddress(repoUrl) ? { sshKeyChoice: 'own' as const } : {}),
    };
  }
  if (s.source === 'import_folder') return { name, source: 'import_folder', folder: s.folder };
  const referenceDocs = s.referenceDocs.trim();
  const referenceUrls = parseReferenceUrls(s.referenceUrlsText).urls;
  return {
    name,
    source: 'new',
    mode: 'wizard',
    appType: s.appType ?? 'custom',
    ...(s.presetId ? { presetId: s.presetId } : {}),
    choices: cleanChoices(s.choices),
    gates: { ...s.gates },
    startFactory: s.startFactory,
    vision: s.vision.trim(),
    defaultBranch: s.defaultBranch.trim() || 'main',
    techStack: { versionPolicy: s.versionPolicy },
    ...(referenceDocs ? { referenceDocs } : {}),
    ...(referenceUrls.length > 0 ? { referenceUrls } : {}),
  };
}

/** `POST /api/projects/preview`: the create body with the files' name, type and size, never their bytes. */
export function buildPreviewBody(s: WizardState): ProjectPreviewBody {
  const { materials: _none, ...body } = buildCreateBody(s);
  return isImport(s.source) || s.materials.length === 0
    ? body
    : { ...body, materials: materialInfos(s.materials) };
}

/** `POST /api/projects` for a new project, with the files read and encoded now. */
export async function buildCreateBodyWithFiles(s: WizardState): Promise<CreateProjectBody> {
  const body = buildCreateBody(s);
  if (isImport(s.source) || s.materials.length === 0) return body;
  return { ...body, materials: await encodeMaterials(s.materials) };
}

/** `POST /api/projects/:id/adopt` (and its preview). */
export function buildAdoptBody(s: WizardState): AdoptProjectBody {
  const approve = s.approveWorktreeYml && canApproveRepoWorktreeYml(s.detect);
  const writable = writableFiles(s.detect);
  const sha = s.detect?.detected.worktreeYml?.sha256;
  return {
    ...(s.appType ? { appType: s.appType } : {}),
    choices: cleanChoices(s.choices),
    gates: { ...s.gates },
    write: s.write.filter((f) => writable.includes(f) && !(approve && f === 'worktreeYml')),
    startFactory: s.startFactory,
    vision: s.vision.trim(),
    approveWorktreeYml: approve,
    ...(approve && sha ? { worktreeYmlSha256: sha } : {}),
  };
}

// --- drafts -----------------------------------------------------------------

export const DRAFT_KEY = 'emberline.wizard.draft';

/**
 * What sessionStorage keeps: the person's choices only, never server state. `v: 2` since 0.6.1: a
 * URL import's empty branch means the repository's default (a `v: 1` draft always held `main`).
 */
export interface WizardDraft {
  v: 2;
  step: StepId;
  source: WizardSource | null;
  name: string;
  appType: ProjectTypeId | null;
  presetId: string | null;
  vision: string;
  referenceDocs: string;
  referenceUrlsText: string;
  /** Names only: files are never stored in the browser. */
  materialNames: string[];
  choices: ProjectChoices;
  dirty: StackDimensionId[];
  defaultBranch: string;
  versionPolicy: string;
  gates: ProjectGateOverrides;
  startFactory: boolean;
  repoUrl: string;
  folder: string;
}

/** Anything the person entered; an import that registered its project counts too. */
export function isDirty(s: WizardState): boolean {
  const fresh = initialWizardState();
  return (Object.keys(fresh) as (keyof WizardState)[]).some(
    (key) => key !== 'step' && JSON.stringify(s[key]) !== JSON.stringify(fresh[key]),
  );
}

/** The draft to keep, or null (nothing entered, or an import whose project already exists). */
export function draftOf(s: WizardState): WizardDraft | null {
  if (!isDirty(s) || s.importProjectId !== null) return null;
  return {
    v: 2,
    step: s.step,
    source: s.source,
    name: s.name,
    appType: s.appType,
    presetId: s.presetId,
    vision: s.vision,
    referenceDocs: s.referenceDocs,
    referenceUrlsText: s.referenceUrlsText,
    materialNames: [
      ...new Set([...s.materials.map((m) => m.name), ...filesToAddAgain(s.materialsNotKept, s.materials)]),
    ].slice(0, 20),
    choices: s.choices,
    dirty: s.dirty,
    defaultBranch: s.defaultBranch,
    versionPolicy: s.versionPolicy,
    gates: s.gates,
    startFactory: s.startFactory,
    // sessionStorage is readable by any script on the origin: never keep a token from the URL.
    repoUrl: stripUrlCredentials(s.repoUrl),
    folder: s.folder,
  };
}

const SOURCES: readonly WizardSource[] = ['preset', 'blank', 'import_url', 'import_folder'];
const STEPS: readonly StepId[] = ['start', 'type', 'repo', 'import', 'stack', 'factory', 'summary'];
const STRING_FIELDS = [
  'name',
  'vision',
  'referenceDocs',
  'referenceUrlsText',
  'defaultBranch',
  'versionPolicy',
  'repoUrl',
  'folder',
] as const;

/**
 * A stored draft, or null when it is missing or corrupt (not JSON, another version, a field of the
 * wrong JSON type). Unknown values inside a well-formed draft are dropped, not trusted.
 */
export function parseDraft(raw: string | null): WizardDraft | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1 && d.v !== 2) return null;
  const base = initialWizardState();
  for (const f of STRING_FIELDS) {
    if (d[f] !== undefined && typeof d[f] !== 'string') return null;
  }
  if (d.startFactory !== undefined && typeof d.startFactory !== 'boolean') return null;

  const appType =
    typeof d.appType === 'string' && getProjectType(d.appType) ? (d.appType as ProjectTypeId) : null;
  const preset = typeof d.presetId === 'string' ? getPreset(d.presetId) : undefined;
  const choices: ProjectChoices = {};
  const rawChoices = d.choices && typeof d.choices === 'object' ? (d.choices as Record<string, unknown>) : {};
  for (const id of STACK_DIMENSION_IDS) {
    const parsed = StackChoice.safeParse(rawChoices[id]);
    if (parsed.success && (appType === null || fitsType(id, parsed.data, appType))) choices[id] = parsed.data;
  }
  const gates = ProjectGateOverrides.safeParse(d.gates);
  const str = (f: (typeof STRING_FIELDS)[number]) => (typeof d[f] === 'string' ? (d[f] as string) : base[f]);
  const source = SOURCES.includes(d.source as WizardSource) ? (d.source as WizardSource) : null;
  // A `v: 1` URL import always held `main`, which was never cloned: it meant the repository's default.
  const defaultBranch =
    d.v === 1 && source === 'import_url' && str('defaultBranch').trim() === 'main'
      ? ''
      : str('defaultBranch');
  return {
    v: 2,
    step: STEPS.includes(d.step as StepId) ? (d.step as StepId) : 'start',
    source,
    name: str('name').slice(0, 200),
    appType,
    presetId: preset && preset.type === appType ? preset.id : null,
    vision: str('vision'),
    referenceDocs: str('referenceDocs'),
    referenceUrlsText: str('referenceUrlsText'),
    materialNames: Array.isArray(d.materialNames)
      ? (d.materialNames as unknown[])
          .filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 255)
          .slice(0, 20)
      : [],
    choices,
    dirty: Array.isArray(d.dirty)
      ? STACK_DIMENSION_IDS.filter((id) => (d.dirty as unknown[]).includes(id) && choices[id] !== undefined)
      : [],
    defaultBranch,
    versionPolicy: VERSION_POLICIES.some((p) => p.id === d.versionPolicy)
      ? (d.versionPolicy as string)
      : base.versionPolicy,
    gates: gates.success ? gates.data : {},
    startFactory: typeof d.startFactory === 'boolean' ? d.startFactory : !isImport(d.source as WizardSource),
    repoUrl: stripUrlCredentials(str('repoUrl')),
    folder: str('folder'),
  };
}

/** The state of a draft, on the furthest of its steps the rail can reach (never past an import's creation). */
function restoreDraft(d: WizardDraft): WizardState {
  const { v: _version, materialNames, ...fields } = d;
  const s: WizardState = {
    ...initialWizardState(),
    ...fields,
    materialsNotKept: materialNames,
    nameError: null,
    furthest: 0,
    step: 'start',
  };
  const steps = stepsFor(s.source);
  const wanted = Math.max(0, steps.indexOf(d.step));
  let at = 0;
  for (let i = 1; i <= wanted; i++) {
    const step = steps[i]!;
    // Import steps from `import` on need the server; the draft stops at the repository step.
    if (step === 'import' || !isStepValid(s, steps[i - 1]!)) break;
    at = i;
  }
  return { ...s, step: steps[at]!, furthest: at };
}

/** One gate row in the Factory step: the choice and the three options, Inherit naming the global value. */
export function gateOptions(
  global: Partial<Record<ProjectGateKey, boolean>> | undefined,
  key: ProjectGateKey,
): { value: GateChoice; label: string }[] {
  const g = global?.[key];
  return [
    {
      value: 'inherit',
      label: g === undefined ? t('Inherit (global)') : g ? t('Inherit (On)') : t('Inherit (Off)'),
    },
    { value: 'on', label: t('On') },
    { value: 'off', label: t('Off') },
  ];
}

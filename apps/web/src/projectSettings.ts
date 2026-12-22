import {
  type ApproveWorktreeConfigBody,
  PROJECT_GATE_KEYS,
  WORKTREE_YML_EDIT_IN_SETTINGS,
  type ProjectGateKey,
  type ProjectGateOverrides,
  type ProjectSettingsResponse,
  type UpdateProjectSettingsBody,
  type WorktreeConfigStatusResponse,
} from '@emberline/protocol';
import { ApiRequestError, errorMessage } from './api';

export type GateChoice = 'inherit' | 'on' | 'off';

export const GATE_LABELS: Record<ProjectGateKey, { label: string; hint: string }> = {
  selfHealingBuildGate: {
    label: 'Build and test before a merge',
    hint: 'A failure goes back to the agent',
  },
  antiSlopGate: {
    label: 'Look for unfinished code',
    hint: 'Stop placeholder code and leftover debug output',
  },
  secretGuardGate: {
    label: 'Look for secrets',
    hint: 'Stop a merge or commit that contains keys or passwords',
  },
  crossProviderCritic: {
    label: 'Review by a second agent',
    hint: 'Another agent reads each finished run before you do',
  },
  mergeWhenChecksPass: {
    label: 'Merge when checks pass',
    hint: 'Merge finished work into main and close its task, without waiting for you',
  },
  requireCompletionSignal: {
    label: 'Agent must say it is finished',
    hint: 'A run that only stops does not count as done',
  },
};

export function gateChoice(overrides: ProjectGateOverrides, key: ProjectGateKey): GateChoice {
  const v = overrides[key];
  return v === undefined ? 'inherit' : v ? 'on' : 'off';
}

export interface GateRow {
  key: ProjectGateKey;
  label: string;
  hint: string;
  choice: GateChoice;
  options: { value: GateChoice; label: string }[];
}

/** One row per gate: the current choice and the three options, the first showing what the default is now. */
export function gateChoices(settings: ProjectSettingsResponse): GateRow[] {
  return PROJECT_GATE_KEYS.map((key) => ({
    key,
    ...GATE_LABELS[key],
    choice: gateChoice(settings.gates, key),
    options: [
      { value: 'inherit', label: `Default (${settings.global[key] ? 'on' : 'off'})` },
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off' },
    ],
  }));
}

export function gateUpdate(key: ProjectGateKey, choice: GateChoice): UpdateProjectSettingsBody {
  return { gates: { [key]: choice === 'inherit' ? null : choice === 'on' } };
}

export interface WorktreeBanner {
  kind: 'changed' | 'removed' | 'unreadable' | 'unusable';
  title: string;
  canApprove: boolean;
  approveBody: ApproveWorktreeConfigBody | null;
  errors: string[];
  diff: string;
  /** The diff was cut at its size cap: the person reviews HEAD's whole file instead. */
  truncated: boolean;
  /** HEAD's whole file, for a truncated diff. */
  fullFile: string | null;
}

/** The core's marker at the end of a diff cut at its size cap (worktree-config/diff.ts). */
const DIFF_TRUNCATED = '… diff truncated\n';

const quiet = { truncated: false, fullFile: null } as const;

/** What the worktree.yml review shows for a status response; null when nothing needs attention. */
export function worktreeBanner(s: WorktreeConfigStatusResponse | undefined): WorktreeBanner | null {
  if (!s) return null;
  if (s.headError) {
    return {
      kind: 'unreadable',
      title: "couldn't read worktree.yml from the repository",
      canApprove: false,
      approveBody: null,
      errors: [],
      diff: '',
      ...quiet,
    };
  }
  if (s.removed) {
    return {
      kind: 'removed',
      title: 'worktree.yml was removed — approve removal',
      canApprove: true,
      approveBody: { removal: true },
      errors: [],
      diff: s.diff,
      ...quiet,
    };
  }
  if (!s.changed) return null;
  if (s.unusable) {
    return {
      kind: 'unusable',
      title: "worktree.yml in the repository can't be used — runs keep the approved version",
      canApprove: false,
      approveBody: null,
      errors: s.errors,
      diff: s.diff,
      ...quiet,
    };
  }
  const canApprove = s.head !== null && s.errors.length === 0;
  const truncated = s.diff.endsWith(DIFF_TRUNCATED);
  return {
    kind: 'changed',
    title: 'worktree.yml changed — review',
    canApprove,
    approveBody: canApprove && s.head ? { sha256: s.head.sha256 } : null,
    errors: s.errors,
    diff: s.diff,
    truncated,
    fullFile: truncated ? (s.head?.content ?? null) : null,
  };
}

/** Approve is offered once the person can see everything they approve: a truncated diff needs the full file open. */
export function approveEnabled(
  banner: WorktreeBanner,
  view: { busy: boolean; fullFileShown: boolean },
): boolean {
  return banner.canApprove && !view.busy && (!banner.truncated || view.fullFileShown);
}

export const WORKTREE_TEMPLATE = 'version: 1\n';
export const WORKTREE_SAVE_LABEL = 'Save and approve';
export const WORKTREE_EDIT_HINT =
  'Saving commits the file to main and approves it. Runs use it from their next start.';
export const WORKTREE_VALIDATE_DELAY_MS = 400;
/** `/projects/:id/settings?edit=worktree` opens the editor. */
export const WORKTREE_EDIT_PARAM = 'edit=worktree';

/** HEAD's content and sha256, or the empty template and null when HEAD has no usable file. */
export function worktreeEditorStart(s: WorktreeConfigStatusResponse | undefined): {
  content: string;
  baseSha256: string | null;
} {
  return s?.head
    ? { content: s.head.content, baseSha256: s.head.sha256 }
    : { content: WORKTREE_TEMPLATE, baseSha256: null };
}

export function worktreeSaveEnabled(v: { errors: string[]; validating: boolean; busy: boolean }): boolean {
  return v.errors.length === 0 && !v.validating && !v.busy;
}

/** What a failed save shows: its message, the schema errors of a 400, and whether to offer Reload (any 409). */
export function worktreeSaveFailure(err: unknown): { message: string; errors: string[]; reload: boolean } {
  if (err instanceof ApiRequestError) {
    const errors = err.data.errors;
    return {
      message: err.message,
      errors:
        err.status === 400 && Array.isArray(errors)
          ? errors.filter((e): e is string => typeof e === 'string')
          : [],
      reload: err.status === 409,
    };
  }
  return { message: errorMessage(err), errors: [], reload: false };
}

/** The Board banner offers Edit when HEAD's file is unusable. */
export function bannerOffersEdit(banner: WorktreeBanner | null): boolean {
  return banner?.kind === 'unusable';
}

/** Edit opens once HEAD's status has loaded: the editor's base is fixed when it opens. */
export function worktreeEditAvailable(s: WorktreeConfigStatusResponse | undefined): boolean {
  return s !== undefined;
}

/**
 * After worktree.yml changed (approve, editor save, container preview): the answers that depend on the
 * approved file refetch now instead of at their next poll (the Container preview box, the Preview &
 * Build hint, the Repository block's ahead count).
 */
export async function refreshWorktreeConfigViews(
  client: { invalidateQueries: (filters: { queryKey: unknown[] }) => Promise<unknown> },
  projectId: string,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: ['api', `/api/projects/${projectId}/container-preview`] }),
    client.invalidateQueries({ queryKey: ['api', `/api/projects/${projectId}/repository`] }),
  ]);
}

export const WORKTREE_RELOAD_WARNING =
  'Reload replaces your edits with the file on main. Copy anything you want to keep, then press Reload again.';
export const WORKTREE_RELOAD_DISCARD_LABEL = 'Discard my edits and reload';

/** The editor's Reload: edits are replaced only after one warning (a second press), never while busy. */
export function worktreeReloadStep(v: {
  busy: boolean;
  edited: boolean;
  warned: boolean;
}): 'ignore' | 'warn' | 'fetch' {
  if (v.busy) return 'ignore';
  return v.edited && !v.warned ? 'warn' : 'fetch';
}

/** The Code Explorer's note on worktree.yml: main's file is edited in Project settings, a run's copy is read-only. */
export function worktreeYmlExplorerNote(targetId: string): { text: string; link: string } {
  return targetId === 'main'
    ? { text: WORKTREE_YML_EDIT_IN_SETTINGS, link: 'Open Project settings' }
    : {
        text: "This is the run's copy. Runs use the approved file from main, which you edit in Project settings.",
        link: "Edit main's worktree.yml",
      };
}

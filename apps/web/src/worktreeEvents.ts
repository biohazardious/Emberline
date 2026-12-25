import { t } from './i18n';
/** Run timeline labels for the worktree lifecycle events (worktree.yml copy, setup, teardown, prune). */
export const WORKTREE_EVENT_LABELS: Record<string, string> = {
  worktree_waits_for_disk: t('files are made once the disk has room'),
  worktree_made: t('files made'),
  worktree_copied: t('files copied into the worktree'),
  worktree_copy_skipped: t('copy skipped'),
  worktree_setup_pending: t('worktree setup queued'),
  worktree_toolchain_installed: t('package manager installed for setup'),
  worktree_toolchain_failed: t('package manager install failed'),
  worktree_setup_started: t('worktree setup started'),
  worktree_setup_finished: t('worktree setup finished'),
  worktree_setup_failed: t('worktree setup failed'),
  worktree_setup_skipped: t('worktree setup cut short'),
  worktree_teardown_failed: t('worktree teardown failed'),
  worktree_pruned: t('worktree pruned'),
  worktree_prune_failed: t('worktree could not be removed'),
  build_outputs_archive_shared: t('build outputs: see the run that removed the worktree'),
};

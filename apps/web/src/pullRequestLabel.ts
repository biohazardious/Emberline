import type { ForgePullRequest } from '@emberline/protocol';
import { t } from './i18n';

const STATE: Record<ForgePullRequest['state'], string> = {
  open: t('open'),
  closed: t('closed'),
  merged: t('merged'),
};
const CHECKS: Record<ForgePullRequest['ciStatus'], string | null> = {
  pending: t('CI running'),
  success: t('CI passed'),
  failure: t('CI failed'),
  unknown: null,
};

/** A pull request in one line: its number, its state, and its checks if the forge tells. */
export const pullRequestLabel = (
  pr: Pick<ForgePullRequest, 'provider' | 'number' | 'state' | 'ciStatus'>,
): string =>
  [
    `${pr.provider === 'gitlab' ? t('Merge request') : t('Pull request')} ${pr.number}`,
    STATE[pr.state],
    CHECKS[pr.ciStatus],
  ]
    .filter(Boolean)
    .join(', ');

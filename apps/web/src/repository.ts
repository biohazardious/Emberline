import type { ForgeOwner, RepositoryStatus } from '@emberline/protocol';
import { ApiRequestError } from './api';
import { PROVIDER_LABEL } from './forgeAccounts';
import { t } from './i18n';

const NOT_GIT = t('This project folder is not a git repository.');
export const commits = (n: number) => (n === 1 ? t('{n} commit', { n }) : t('{n} commits', { n }));

export function mainStateText(s: RepositoryStatus): string {
  if (!s.isGitRepo) return NOT_GIT;
  switch (s.mainState) {
    case 'no_remote':
      return t('No remote yet');
    case 'unpublished':
      return t('Not published yet');
    case 'up_to_date':
      return t('Up to date');
    case 'ahead':
      return t('{commits} not pushed', { commits: commits(s.ahead ?? 0) });
    case 'behind':
    case 'diverged':
      return s.behind
        ? t("Remote has {commits} {defaultBranch} doesn't have", {
            commits: commits(s.behind),
            defaultBranch: s.defaultBranch,
          })
        : t("Remote has commits {defaultBranch} doesn't have", { defaultBranch: s.defaultBranch });
    default:
      if (s.remoteError) return t("Couldn't read origin: {remoteError}", { remoteError: s.remoteError });
      return s.checkedAt ? t("Couldn't read origin") : t('Not checked yet');
  }
}

export function accountText(s: RepositoryStatus): { text: string; addAccount: boolean } | null {
  if (!s.originUrl) return null;
  // A forge account's token is for https only; an ssh origin uses Emberline's SSH key (ProjectSshKey).
  if (s.transport === 'ssh')
    return { text: t('None: an ssh origin uses the SSH key below'), addAccount: false };
  if (!s.account)
    return {
      text: t('No forge account for {originHost}', { originHost: s.originHost ?? t('this host') }),
      addAccount: true,
    };
  return {
    text: t('{provider} account {name}', {
      provider: PROVIDER_LABEL[s.account.provider],
      name: s.account.username ?? s.originHost,
    }).trim(),
    addAccount: false,
  };
}

export function pushMainBlocked(s: RepositoryStatus): string | null {
  if (!s.isGitRepo) return NOT_GIT;
  if (!s.branch) return t('The main workspace is not on a branch.');
  if (s.branch !== s.defaultBranch)
    return t('The main workspace is on {branch}, not {defaultBranch}.', {
      branch: s.branch,
      defaultBranch: s.defaultBranch,
    });
  if (!s.hasCommits) return t('{defaultBranch} has no commits yet.', { defaultBranch: s.defaultBranch });
  if (!s.originUrl) return t('Connect a repository first.');
  if (!s.connected) return t('Connect origin under "Connect an existing repository" first.');
  if (s.mainState === 'up_to_date')
    return t('{defaultBranch} is up to date.', { defaultBranch: s.defaultBranch });
  return null;
}

/** The commit Push main would publish: short id and subject. */
export function mainTipText(s: RepositoryStatus): string | null {
  return s.mainTip ? `${s.mainTip.shortSha} ${s.mainTip.subject}` : null;
}

export function lastPushText(s: RepositoryStatus): string | null {
  return s.lastMainPushError
    ? t("{defaultBranch} isn't pushed to {keepPushedBranch}: {lastMainPushError}", {
        defaultBranch: s.defaultBranch,
        keepPushedBranch: s.keepPushedBranch,
        lastMainPushError: s.lastMainPushError,
      })
    : null;
}

/** Whether the factory works on a branch other than the default branch. */
export const hasWorkingBranch = (s: RepositoryStatus): boolean => s.workingBranch !== s.defaultBranch;

/** Where Keep pushed sends the factory's merges, in one line. */
export function keepPushedText(s: RepositoryStatus): string {
  if (hasWorkingBranch(s))
    return t(
      'Pushes {workingBranch} after each factory merge; {defaultBranch} is pushed by Promote and Release on the Git page.',
      { workingBranch: s.workingBranch, defaultBranch: s.defaultBranch },
    );
  return s.pushTarget === 'integration_branch'
    ? t(
        "Keep pushed pushes {defaultBranch} to {keepPushedBranch} after each merge; you merge that branch into {defaultBranch} on the forge. It is Emberline's branch: pushes only fast-forward it and are never forced.",
        { keepPushedBranch: s.keepPushedBranch, defaultBranch: s.defaultBranch },
      )
    : t(
        'Keep pushed pushes {defaultBranch} to {keepPushedBranch} after each merge. It never forces a push.',
        {
          defaultBranch: s.defaultBranch,
          keepPushedBranch: s.keepPushedBranch,
        },
      );
}

/** The commit identity in `Name <email>` form. */
export function identityText(identity: { name: string; email: string }): string {
  return `${identity.name} <${identity.email}>`;
}

/** The owner selected once the owners are read: the chosen one while it is still offered, else the first. */
export function ownerAfterLoad(current: string, owners: readonly ForgeOwner[]): string {
  return owners.some((o) => o.id === current) ? current : (owners[0]?.id ?? '');
}

/**
 * origin as configured holds more than an address (a user name, a token, a query or fragment; core
 * returns it without them), or may hold a password (shown with `***`).
 */
export function originCredentialsText(s: RepositoryStatus): string | null {
  if (s.originMasked)
    return t(
      "The remote URL may hold a password (shown as ***), so Connect is left empty: type the repository's address there without it to use the forge account.",
    );
  return s.originHasCredentials
    ? t(
        "The remote URL holds more than the repository's address, such as a user name or token, which is not shown. Connect the clean URL to use the forge account instead.",
      )
    : null;
}

/**
 * What Connect offers: an origin set outside Emberline, or the clean URL of one holding a token.
 * Never one shown with `***` in place of a password: it is no address, and Connect would refuse it.
 */
export function connectPrefill(s: RepositoryStatus): string | null {
  if (!s.originUrl || s.originMasked) return null;
  return !s.connected || s.originHasCredentials ? s.originUrl : null;
}

/** origin_exists from connect/create: core's own question (it names the clean URL), else null. */
export function replaceOriginQuestion(error: unknown): string | null {
  return error instanceof ApiRequestError && error.code === 'origin_exists' ? error.message : null;
}

/** Create needs owners fetched for the chosen account, one of them chosen, and a name. */
export function createRepoEnabled(v: {
  busy: boolean;
  accountId: string;
  owner: string;
  ownersAccountId: string | null;
  name: string;
}): boolean {
  return (
    !v.busy &&
    Boolean(v.accountId) &&
    v.ownersAccountId === v.accountId &&
    Boolean(v.owner) &&
    Boolean(v.name.trim())
  );
}

/** The form that shows the error of an action key. */
export function repoErrorForm(key: string): 'connect' | 'create' | 'actions' {
  return key === 'connect' ? 'connect' : key === 'create' ? 'create' : 'actions';
}

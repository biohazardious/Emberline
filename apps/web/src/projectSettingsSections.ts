import { t } from './i18n';
import { projectPath } from './projectPaths';
import { WORKTREE_EDIT_PARAM } from './projectSettings';
import { TEST_ACCOUNTS_VIEW } from './testAccounts';

/** The sections of Project settings; the address names the open one (`?tab=schedules`). */
export const PROJECT_SETTINGS_SECTIONS = [
  { id: 'repository', label: t('Repository'), hint: t('Address, branch, pushing, pull requests') },
  { id: 'checks', label: t('Checks'), hint: t('What must pass before a merge') },
  { id: 'agents', label: t('Agents'), hint: t('Summary, skills, who works, local models') },
  {
    id: 'preview',
    label: t('Preview and test accounts'),
    hint: t('How the app starts, and its logins'),
  },
  { id: 'schedules', label: t('Schedules'), hint: t('Tasks that start by themselves') },
  { id: 'analysis', label: t('Analysis'), hint: t('When it starts by itself, and how much it finds') },
  { id: 'usage', label: t('Usage'), hint: t('Tasks, tokens, cost and the limits') },
  { id: 'remove', label: t('Archive or remove'), hint: t('Put it away, or delete it') },
] as const;
export type ProjectSettingsTab = (typeof PROJECT_SETTINGS_SECTIONS)[number]['id'];

export const projectSettingsPath = (projectId: string, tab: ProjectSettingsTab): string =>
  projectPath(projectId, 'settings', { tab });

/**
 * The section an address opens, or null for the list of them. Links that name one thing in a section
 * (the test accounts, the worktree.yml editor) open the section it is in.
 */
export function projectSettingsTab(search: string): ProjectSettingsTab | null {
  const params = new URLSearchParams(search);
  const named = PROJECT_SETTINGS_SECTIONS.find((s) => s.id === params.get('tab'));
  if (named) return named.id;
  if (params.get('view') === TEST_ACCOUNTS_VIEW) return 'preview';
  return search.replace(/^\?/, '').split('&').includes(WORKTREE_EDIT_PARAM) ? 'checks' : null;
}

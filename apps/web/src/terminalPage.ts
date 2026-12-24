import type { TerminalInfo } from '@emberline/protocol';
import { t } from './i18n';
import { projectPath } from './projectPaths';

const KEY = 'emberline.beforeTerminal';

/** Keeps the page a terminal may be opened from; the tab keeps it over a reload. */
export function rememberPage(path: string): void {
  if (path.startsWith('/terminals/')) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Without storage, Back leads to the page the terminal belongs to.
  }
}

/** Where Back leads: the page before the terminal, else the one that lists or starts such terminals. */
export function pageBefore(info: Pick<TerminalInfo, 'projectId'> | undefined): string {
  try {
    const path = sessionStorage.getItem(KEY);
    if (path) return path;
  } catch {
    // As if nothing was kept.
  }
  return info?.projectId
    ? projectPath(info.projectId, 'code', { view: 'shells' })
    : '/settings?tab=providers';
}

/** What core names a terminal of its own, in the interface's language. */
export function terminalTitle(title: string): string {
  // A session from before an update can still have the old name, with a picture in front.
  const [, action, name = ''] =
    /^(?:\p{Extended_Pictographic}\s*)?(Update|Install|Login|Sign in to)(?: ·)? (.+)$/u.exec(title) ?? [];
  if (action === 'Update') return t('Update {name}', { name });
  if (action === 'Install') return t('Install {name}', { name });
  if (action) return t('Sign in to {name}', { name });
  // A shell outside a project is in the folder that holds them all.
  if (title === 'Shell · workspaces') return t('Shell');
  if (title.startsWith('Shell · ')) return t('Shell · {project}', { project: title.slice(8) });
  return title;
}

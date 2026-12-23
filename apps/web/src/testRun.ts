/** A run for test fixtures; `status` is merged into a working one. */
import type { Project, Run, RunStatus } from '@emberline/protocol';
import { testStatus } from './testStatus';
import { t } from './i18n';

export function testRun(
  id: string,
  { status, ...patch }: Omit<Partial<Run>, 'status'> & { status?: Partial<RunStatus> } = {},
): Run {
  return {
    id,
    projectId: 'p1',
    ticketId: null,
    title: t('Run {id}', { id }),
    agent: 'claude',
    persona: 'coder',
    state: 'working',
    prompt: t('Do it'),
    permissionMode: 'default',
    branch: `emberline/${id}`,
    worktreePath: `/w/${id}`,
    terminalId: `term-${id}`,
    agentSessionId: null,
    lastEvent: null,
    stateChangedAt: '2026-12-01T10:00:00.000Z',
    createdAt: '2026-12-01T09:00:00.000Z',
    endedAt: null,
    resumable: false,
    cancelled: false,
    model: null,
    credential: 'login',
    routes: [],
    routeIndex: 0,
    predecessorRunId: null,
    handedOffTo: null,
    contender: null,
    attention: null,
    reviewReady: false,
    status: testStatus(status),
    ...patch,
  } as Run;
}

export const testProject = (id: string, name: string): Project => ({
  id,
  name,
  slug: name.toLowerCase(),
  path: `/workspaces/${name.toLowerCase()}`,
  repoUrl: null,
  defaultBranch: 'main',
  appType: 'fullstack',
  description: '',
  techStack: null,
  createdAt: '2026-12-01T00:00:00.000Z',
});

/** happy-dom lacks the dialog element's methods. */
export function installDialog(): void {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

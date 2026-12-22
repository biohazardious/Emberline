// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { EMPTY_SELECTION } from './boardSelection';
import { BoardColumnsSection } from './components/board/BoardColumnsSection';
import type { BoardCtx } from './components/board/boardMeta';
import { CodeExplorerTree } from './components/codeExplorer/CodeExplorerTree';
import { AccountSection } from './components/settings/AccountSection';
import { McpPluginsSection } from './components/settings/McpPluginsSection';
import { QuotaSection } from './components/settings/QuotaSection';
import { SshKeySection } from './components/settings/SshKeySection';
import { apiRoutes, cleanup, click, deferred, getButton, renderDom, waitFor } from './domRender';
import { PlanPage } from './pages/PlanPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

afterEach(cleanup);

function makeBoardCtx(overrides: Partial<BoardCtx> = {}): BoardCtx {
  return {
    projectId: 'p1',
    project: undefined,
    tickets: undefined,
    allColumns: new Map(),
    visibleColumns: new Map(),
    latestRun: new Map(),
    canSeed: false,
    bulkSelection: {
      active: false,
      selection: EMPTY_SELECTION,
      isSelected: () => false,
      toggle: () => undefined,
      toggleColumn: () => undefined,
      columnSelected: () => false,
      replace: () => undefined,
      setActive: () => undefined,
    },
    onBulkApplied: () => undefined,
    filter: '',
    filterActive: false,
    filteredCount: 0,
    updateFilter: () => undefined,
    openImport: () => undefined,
    patchTicket: () => undefined,
    error: undefined,
    setError: () => undefined,
    blockedDrop: undefined,
    missingDrop: undefined,
    resolvingNotice: undefined,
    conflictDrop: undefined,
    clearConflictDrop: () => undefined,
    clearBlockedDrop: () => undefined,
    clearMissingDrop: () => undefined,
    clearResolvingNotice: () => undefined,
    moveTicket: () => Promise.resolve(),
    openTicket: () => undefined,
    ...overrides,
  };
}

describe('Extracted page sections: loading, empty and error states', () => {
  it('shows the plan loading, failing with a retry, and empty', async () => {
    const pending = deferred<unknown>();
    let answer: () => unknown = () => pending.promise;
    vi.mocked(api).mockImplementation(
      apiRoutes({ 'GET /api/runs': () => [], 'GET /api/projects/p1/roadmap': () => answer() }),
    );
    const { container } = await renderDom(createElement(PlanPage, { projectId: 'p1' }));
    expect(container.querySelector('[aria-busy="true"]')?.textContent).toContain('Loading the plan');

    answer = () => ({ totalItems: 0, completedItems: 0, milestones: [], suggestions: [] });
    pending.reject(new Error('gateway timeout'));
    await waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('gateway timeout'),
    );
    await click(getButton('Retry', container));
    await waitFor(() => expect(container.textContent).toContain('No ideas yet.'));
  });

  it('renders loading, empty and error+Retry states for Settings sections', async () => {
    const pending = deferred<unknown>();
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/scheduler': () => pending.promise,
        'GET /api/ssh-key': () => {
          throw new ApiRequestError(503, 'unavailable', 'ssh store offline');
        },
        'GET /api/ssh-host-keys': () => ({ hosts: [] }),
      }),
    );

    const quotaView = await renderDom(createElement(QuotaSection));
    expect(quotaView.container.querySelector('[aria-busy="true"]')?.textContent).toContain('Loading quota');

    const sshView = await renderDom(createElement(SshKeySection));
    await waitFor(() => {
      expect(sshView.container.querySelector('[role="alert"]')?.textContent).toContain('ssh store offline');
    });

    const acctView = await renderDom(createElement(AccountSection, { empty: true }));
    expect(acctView.container.textContent).toContain('Account settings are not available.');

    const retryMcp = vi.fn(() => Promise.resolve());
    const mcpView = await renderDom(
      createElement(McpPluginsSection, {
        mcpServers: [],
        skillPlugins: [],
        saving: false,
        loadError: new Error('registry unreachable'),
        onRetry: retryMcp,
        onChangeMcpServers: () => undefined,
        onChangeSkillPlugins: () => undefined,
        onSave: () => undefined,
      }),
    );
    expect(mcpView.container.querySelector('[role="alert"]')?.textContent).toContain('registry unreachable');
    await click(getButton('Retry', mcpView.container));
    expect(retryMcp).toHaveBeenCalledTimes(1);
  });

  it('renders loading, empty and error+Retry states for Board and Code Explorer sections', async () => {
    const retryBoard = vi.fn(() => Promise.resolve());
    const boardView = await renderDom(
      createElement(BoardColumnsSection, { ctx: makeBoardCtx(), loading: true }),
    );
    expect(boardView.container.querySelector('[aria-busy="true"]')?.textContent).toContain('Loading tasks');

    await boardView.rerender(
      createElement(BoardColumnsSection, {
        ctx: makeBoardCtx(),
        loadError: new Error('tickets 502'),
        onRetry: retryBoard,
      }),
    );
    expect(boardView.container.querySelector('[role="alert"]')?.textContent).toContain('tickets 502');
    await click(getButton('Retry', boardView.container));
    expect(retryBoard).toHaveBeenCalledTimes(1);

    await boardView.rerender(createElement(BoardColumnsSection, { ctx: makeBoardCtx({ tickets: [] }) }));
    expect(boardView.container.textContent).toContain('Work that is not ready yet');

    const retryFiles = vi.fn();
    const treeView = await renderDom(
      createElement(CodeExplorerTree, {
        projectId: 'p1',
        targetId: 'main',
        allEntries: [],
        visibleEntries: [],
        loading: true,
        hasData: false,
        hasError: false,
        filterText: '',
        onFilterTextChange: () => undefined,
        collapsedDirs: new Set<string>(),
        onToggleDir: () => undefined,
        activePath: null,
        onOpenFile: () => undefined,
        onDeleteFile: () => undefined,
        onRefresh: retryFiles,
        uploading: false,
        uploadTargetDir: '',
        onUploadTargetDirChange: () => undefined,
        onUploadFiles: () => Promise.resolve(),
        onCreateFile: () => Promise.resolve(false),
      }),
    );
    expect(treeView.container.querySelector('[aria-busy="true"]')?.textContent).toContain(
      'Loading workspace files',
    );

    await treeView.rerender(
      createElement(CodeExplorerTree, {
        projectId: 'p1',
        targetId: 'main',
        allEntries: [],
        visibleEntries: [],
        loading: false,
        hasData: false,
        hasError: true,
        loadError: new Error('disk busy'),
        filterText: '',
        onFilterTextChange: () => undefined,
        collapsedDirs: new Set<string>(),
        onToggleDir: () => undefined,
        activePath: null,
        onOpenFile: () => undefined,
        onDeleteFile: () => undefined,
        onRefresh: retryFiles,
        uploading: false,
        uploadTargetDir: '',
        onUploadTargetDirChange: () => undefined,
        onUploadFiles: () => Promise.resolve(),
        onCreateFile: () => Promise.resolve(false),
      }),
    );
    expect(treeView.container.querySelector('[role="alert"]')?.textContent).toContain('disk busy');
    await click(getButton('Retry', treeView.container));
    expect(retryFiles).toHaveBeenCalledTimes(1);

    await treeView.rerender(
      createElement(CodeExplorerTree, {
        projectId: 'p1',
        targetId: 'main',
        allEntries: [],
        visibleEntries: [],
        loading: false,
        hasData: true,
        hasError: false,
        filterText: '',
        onFilterTextChange: () => undefined,
        collapsedDirs: new Set<string>(),
        onToggleDir: () => undefined,
        activePath: null,
        onOpenFile: () => undefined,
        onDeleteFile: () => undefined,
        onRefresh: retryFiles,
        uploading: false,
        uploadTargetDir: '',
        onUploadTargetDirChange: () => undefined,
        onUploadFiles: () => Promise.resolve(),
        onCreateFile: () => Promise.resolve(false),
      }),
    );
    expect(treeView.container.textContent).toContain('No matching files in workspace.');
  });
});

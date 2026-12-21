// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Run } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { AnswerDialogView } from './components/AnswerDialog';
import { RunInspector } from './components/RunInspector';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { TerminalPage } from './pages/TerminalPage';
import { visibleWordCount } from './uxDensity';
import { testStatus } from './testStatus';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./components/TerminalView', () => ({
  TerminalView: () => createElement('div', { className: 'test-terminal' }),
}));

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * 0.9.3 default-view word counts measured with `visibleWordCount` before the M6 redesign (AC-6.5: <= 75% budget).
 */
export const RUN_INSPECTOR_HEADER_093_BASELINE_WORDS = 13;
export const RUN_INSPECTOR_HEADER_WORD_BUDGET = Math.floor(RUN_INSPECTOR_HEADER_093_BASELINE_WORDS * 0.75);

export const RUN_INSPECTOR_FINISHED_093_BASELINE_WORDS = 47;
export const RUN_INSPECTOR_FINISHED_WORD_BUDGET = Math.floor(
  RUN_INSPECTOR_FINISHED_093_BASELINE_WORDS * 0.75,
);

export const ANSWER_DIALOG_093_BASELINE_WORDS = 47;
export const ANSWER_DIALOG_WORD_BUDGET = Math.floor(ANSWER_DIALOG_093_BASELINE_WORDS * 0.75);

function makeRun(id: string, overrides: Partial<Run> = {}): Run {
  return {
    id,
    projectId: 'p1',
    ticketId: 't1',
    title: 'EL-1 Fix login redirect',
    agent: 'claude',
    persona: 'coder',
    state: 'waiting_input',
    prompt: 'Fix the login redirect loop.',
    permissionMode: 'default',
    branch: 'emberline/el-1',
    worktreePath: '/workspaces/alpha/.worktrees/r1',
    terminalId: 'term-1',
    agentSessionId: 'sess-1',
    lastEvent: 'question',
    stateChangedAt: '2026-10-18T12:00:00.000Z',
    createdAt: '2026-10-18T11:00:00.000Z',
    endedAt: null,
    resumable: true,
    cancelled: false,
    status: testStatus(),
    model: 'opus',
    credential: 'login',
    routes: [{ agent: 'claude', model: 'opus', credential: 'login' }],
    routeIndex: 0,
    predecessorRunId: null,
    handedOffTo: null,
    attention: {
      reason: 'question',
      detail: null,
      since: '2026-10-18T11:59:00.000Z',
      occurrence: `${id}:question:e1`,
    },
    reviewReady: false,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

describe('AC-6.5 word density budgets for RunInspector and AnswerDialog', () => {
  it('keeps the RunInspector header and finished run view at or under 75% of the 0.9.3 baseline', async () => {
    const finishedRun = makeRun('r2', {
      ticketId: 't2',
      title: 'EL-2 Add audit log',
      state: 'done',
      endedAt: '2026-10-18T12:00:00.000Z',
      terminalId: null,
      attention: null,
      reviewReady: true,
      lastEvent: 'ticket_complete',
    });

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/runs/r2': () => ({
          ...finishedRun,
          events: [
            {
              id: 1,
              runId: 'r2',
              ts: '2026-10-18T11:59:00.000Z',
              source: 'hook',
              type: 'stop',
              state: 'done',
              payload: { message: 'All checks passed.' },
            },
          ],
          finalMessage: 'Implemented audit log.',
          lastScreen: '$ pnpm test\nPASS',
        }),
        'GET /api/runs/r2/build-outputs': () => ({ worktreePath: finishedRun.worktreePath, outputs: [] }),
        'GET /api/factory/settings': () => ({ enabledProviders: ['claude'], personaRoutes: {} }),
        'GET /api/scheduler': () => ({
          maxConcurrentRuns: 2,
          busy: 0,
          queued: 0,
          rateLimited: 0,
          window: null,
          windows: [],
        }),
      }),
    );

    const { container } = await renderDom(
      createElement(RunInspector, {
        run: finishedRun,
        projectName: 'Alpha',
        onClose: () => undefined,
      }),
    );
    await waitFor(() => expect(container.textContent).toContain('All checks passed.'));

    const header = container.querySelector('header')!;
    expect(visibleWordCount(header)).toBeLessThanOrEqual(RUN_INSPECTOR_HEADER_WORD_BUDGET);
    expect(visibleWordCount(container)).toBeLessThanOrEqual(RUN_INSPECTOR_FINISHED_WORD_BUDGET);

    expect(container.querySelector('[aria-label="Outcome"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Activity"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Handoff"]')).not.toBeNull();

    // Raw event payloads and last terminal screen are behind disclosures
    expect(container.textContent).not.toContain('$ pnpm test');
    await click(getButton('Last terminal screen', container));
    expect(container.textContent).toContain('$ pnpm test');

    await click(getButton('Payload', container));
    expect(container.textContent).toContain('"message": "All checks passed."');
  });

  it('keeps the AnswerDialogView default view at or under 75% of the 0.9.3 baseline', async () => {
    const { container } = await renderDom(
      createElement(AnswerDialogView, {
        heading: { key: 'EL-1', title: 'Pick a colour' },
        agent: 'claude',
        waited: '5m',
        question: {
          kind: 'question',
          text: 'Which colour?',
          source: 'last_message',
          options: [
            { label: 'Red', detail: null },
            { label: 'Green', detail: 'cooler' },
          ],
          picker: false,
          pickerChips: false,
          suggest: { available: false, reason: 'Claude Code is not signed in.' },
        },
        text: '',
        files: [],
        problems: [],
        busy: false,
        suggesting: false,
        error: null,
        onText: () => undefined,
        onOption: () => undefined,
        onSuggest: () => undefined,
        onFiles: () => undefined,
        onRemoveFile: () => undefined,
        onSend: () => undefined,
        onCancel: () => undefined,
      }),
    );

    expect(visibleWordCount(container)).toBeLessThanOrEqual(ANSWER_DIALOG_WORD_BUDGET);
    expect(container.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('renders TerminalPage with title and state in one line and icon buttons with aria-labels', async () => {
    const r1 = makeRun('r1');
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/terminals': () => [{ id: 'term-1', title: 'EL-1 Fix login redirect', runId: 'r1' }],
        'GET /api/runs': () => [r1],
      }),
    );

    const { container } = await renderDom(createElement(TerminalPage, { id: 'term-1' }), {
      path: '/terminals/term-1',
    });
    await waitFor(() => expect(container.textContent).toContain('EL-1 Fix login redirect'));

    expect(container.querySelector('button[aria-label="Back to the previous page"]')).not.toBeNull();
    expect(container.querySelector('a[aria-label="Open review"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Refresh terminal metadata"]')).not.toBeNull();
  });

  it('enforces token-only colours, >= 0.8rem font sizes, and zero inline styles in target files', () => {
    for (const rel of ['components/runInspector/run-inspector.css']) {
      const css = readFileSync(resolve(HERE, rel), 'utf8');
      expect(css, `${rel} must not contain hardcoded hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(css, `${rel} must not contain px font-size`).not.toMatch(/font-size:\s*[0-9.]+px/);
      const fontSizes = [...css.matchAll(/font-size:\s*([0-9.]+)rem/g)].map((m) => Number(m[1]));
      expect(fontSizes.length).toBeGreaterThan(0);
      for (const rem of fontSizes) {
        expect(rem).toBeGreaterThanOrEqual(0.8);
      }
    }

    const targetComponentFiles = [
      'components/RunInspector.tsx',
      'components/runInspector/runInspectorMeta.ts',
      'components/runInspector/RunFailureBanner.tsx',
      'components/runInspector/RunEventTimeline.tsx',
      'components/RunOutcome.tsx',
      'components/HoldRecovery.tsx',
      'components/AnswerDialog.tsx',
      'pages/TerminalPage.tsx',
    ];
    for (const rel of targetComponentFiles) {
      const src = readFileSync(resolve(HERE, rel), 'utf8');
      expect(src, `${rel} must not contain inline styles`).not.toContain('style={{');
      expect(src.split('\n').length, `${rel} must stay under 450 lines`).toBeLessThan(450);
    }
  });
});

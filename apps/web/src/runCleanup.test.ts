// @vitest-environment happy-dom
import type { PruneWorktreeResponse, Run } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { useRunCleanup } from './components/runInspector/useRunCleanup';
import { apiRoutes, cleanup, click, deferred, getButton, renderDom, settle, waitFor } from './domRender';
import { PRUNE_FAILED_TEXT, PRUNE_PENDING_TEXT } from './gcSummary';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const ended = testRun('r1', { endedAt: '2026-12-01T10:00:00.000Z', status: { kind: 'done' } });
let prune: (body: unknown) => unknown;
let events: { id: number; type: string }[];
let detail: Promise<unknown> | undefined;
let deleted: number;
const answer = (patch: Partial<PruneWorktreeResponse>) => ({
  runId: 'r1',
  worktreePath: '/w/r1',
  removed: false,
  ...patch,
});

beforeEach(() => {
  events = [];
  detail = undefined;
  deleted = 0;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs/r1': () => detail ?? { ...ended, events },
      'POST /api/runs/r1/worktree/prune': (body) => prune(body),
      'DELETE /api/runs/r1': () => {
        deleted++;
        return { ok: true };
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const onDeleted = vi.fn();
function Probe({ run }: { run: Run }) {
  const { items, notice } = useRunCleanup(run, onDeleted);
  return createElement(
    'div',
    null,
    items.map((i) => createElement('button', { key: i.id, type: 'button', onClick: i.onSelect }, i.label)),
    createElement('section', null, notice),
  );
}
const text = () => document.querySelector('section')!.textContent;
const confirmBox = () => document.querySelector('[role="alertdialog"]')!;

describe('taking a finished run apart', () => {
  it('offers nothing while the agent runs', async () => {
    await renderDom(createElement(Probe, { run: testRun('r1') }));
    expect(document.querySelector('button')).toBeNull();
  });

  it('removes a worktree with unmerged work only after a second yes', async () => {
    const bodies: unknown[] = [];
    prune = (body) => {
      bodies.push(body);
      if (bodies.length === 1)
        throw new ApiRequestError(409, 'worktree_has_work', '2 commits are not merged.');
      return answer({ removed: true });
    };
    await renderDom(createElement(Probe, { run: ended }));
    await click(getButton('Remove worktree'));
    await waitFor(() => expect(text()).toContain('2 commits are not merged. Remove the worktree anyway?'));
    await click(getButton('Remove worktree', confirmBox()));
    await waitFor(() => expect(bodies).toEqual([{}, { force: true }]));
  });

  it('follows a teardown that goes on in the background to its failure, whatever happens later', async () => {
    prune = () => answer({ pending: true, since: 7 });
    const view = await renderDom(createElement(Probe, { run: ended }));
    await click(getButton('Remove worktree'));
    await waitFor(() => expect(text()).toContain(PRUNE_PENDING_TEXT));
    events = [{ id: 8, type: 'worktree_prune_failed' }];
    await view.rerender(createElement(Probe, { run: { ...ended, lastEvent: 'worktree_prune_failed' } }));
    await waitFor(() => expect(text()).toContain(PRUNE_FAILED_TEXT));
    // A read that is still out, or fails, does not bring the running note back.
    const read = deferred<unknown>();
    detail = read.promise;
    await view.rerender(createElement(Probe, { run: { ...ended, lastEvent: 'resume_failed' } }));
    await settle(50);
    expect(text()).toContain(PRUNE_FAILED_TEXT);
    read.reject(new Error('offline'));
    await settle(50);
    expect(text()).toContain(PRUNE_FAILED_TEXT);
  });

  it('deletes the run after a yes, then closes it', async () => {
    await renderDom(createElement(Probe, { run: ended }));
    await click(getButton('Delete run'));
    expect(deleted).toBe(0);
    await click(getButton('Delete run', confirmBox()));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(deleted).toBe(1);
  });
});

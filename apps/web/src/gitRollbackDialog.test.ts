// @vitest-environment happy-dom
import type { GitRollbackPreview } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { returnsNotes, RollbackDialog } from './components/git/RollbackDialog';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { installDialog } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const SHA = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const URL = '/api/projects/p1/git/rollback';
let preview: GitRollbackPreview;
let sent: unknown[];
let refuse: Error | undefined;
let onClose: () => void;

beforeEach(() => {
  installDialog();
  onClose = vi.fn();
  sent = [];
  refuse = undefined;
  preview = {
    branch: 'main',
    head: HEAD,
    count: 2,
    commits: [
      { shortSha: 'bbbbbbb', subject: 'feat: worse' },
      { shortSha: 'ccccccc', subject: 'feat: bad' },
    ],
    dirty: false,
    onOrigin: false,
    autoPull: true,
    runs: [],
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      [`GET ${URL}?sha=${SHA}`]: () => preview,
      [`POST ${URL}`]: (body) => {
        sent.push(body);
        if (refuse) throw refuse;
        return { branch: 'main', sha: SHA, backup: 'main-1' };
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = () => renderDom(createElement(RollbackDialog, { projectId: 'p1', sha: SHA, onClose }));

describe('the roll back dialog', () => {
  it('names every commit that goes, and sends the branch tip the person saw', async () => {
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('main loses 2 commits'));
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'bbbbbbb feat: worse',
      'ccccccc feat: bad',
    ]);
    expect(sent).toEqual([]);
    await click(getButton('Roll back 2 commits'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{ sha: SHA, head: HEAD }]);
  });

  it('is blocked by uncommitted changes', async () => {
    preview = { ...preview, dirty: true };
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('uncommitted changes'));
    expect(getButton('Roll back 2 commits').disabled).toBe(true);
  });

  it('stays open with the reason when the server refuses', async () => {
    refuse = new ApiRequestError(409, 'moved', 'main has new commits.');
    const { container } = await open();
    await waitFor(() => expect(container.textContent).toContain('main loses'));
    await click(getButton('Roll back 2 commits'));
    await waitFor(() => expect(container.textContent).toContain('main has new commits.'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says what would bring the commits back', () => {
    expect(returnsNotes(preview)).toEqual([]);
    expect(returnsNotes({ ...preview, onOrigin: true })[0]).toContain('auto-pull brings them back');
    expect(returnsNotes({ ...preview, onOrigin: true, autoPull: false })[0]).toContain('next pull');
    expect(returnsNotes({ ...preview, runs: [{ id: 'r1' } as never] })[0]).toContain('1 run may');
  });
});

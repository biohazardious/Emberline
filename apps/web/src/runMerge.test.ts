import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from './api';
import { leftFilesText } from './reviewComments';
import { mergeRun } from './runMerge';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', async (importOriginal) => ({ ...(await importOriginal<object>()), api }));

const run = { id: 'r1', projectId: 'p1' };
const sent = () => api.mock.calls.at(-1)?.[2] as unknown;

beforeEach(() => {
  api.mockReset();
});

describe('merging a check of the app that changed files', () => {
  it('names the files, and sends only the yes that was given', async () => {
    api.mockRejectedValue(new ApiRequestError(409, 'check_left_files', 'no', { files: ['a.js'] }));
    expect(await mergeRun(run)).toEqual({ kind: 'left_files', files: ['a.js'] });
    expect(sent()).toEqual({ runId: 'r1' });
    await mergeRun(run, { force: true, acceptFiles: true });
    expect(sent()).toEqual({ runId: 'r1', force: true, acceptFiles: true });
  });

  it('says which task it is, when that is known', () => {
    expect(leftFilesText(['a.js'], 'ACT-10')).toBe(
      'ACT-10 only checks the app, but its agent changed a.js. Nothing was merged.',
    );
    expect(leftFilesText(['a.js'], null)).toMatch(/^This run only checks the app/);
  });
});
